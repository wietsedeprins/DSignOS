#!/usr/bin/env bash
# Proves that deploy/backup.sh can bring everything back: makes backups, throws the database and the
# storage away, and restores. This DESTROYS the data of the local stack, so it asks for a flag.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ ${1:-} == --wipe-everything ]] || {
  echo 'This deletes the local database and storage. Use: scripts/backup-drill.sh --wipe-everything' >&2
  exit 1
}

compose() { docker compose --env-file deploy/.env -f deploy/docker-compose.yml "$@"; }
setting() { sed -n "s/^$1=//p" deploy/.env | tail -n 1; }
# shellcheck disable=SC2016 # The container fills in the user.
sql() { compose exec -T postgres sh -c 'psql -v ON_ERROR_STOP=1 -qtA -U "$POSTGRES_USER" "$POSTGRES_DB"' <<<"$1"; }
s3() {
  curl -fsS --aws-sigv4 "aws:amz:$(setting S3_REGION):s3" \
    -u "$(setting S3_ACCESS_KEY):$(setting S3_SECRET_KEY)" "$@"
}
step() { echo; echo "== $*"; }
refuse() { echo "DRILL FAILED: $*" >&2; exit 1; }

DIR=$(setting BACKUP_DIR)
[[ -n $DIR ]] || {
  DIR=$(mktemp -d)
  echo "BACKUP_DIR=$DIR" >>deploy/.env
}
running=$(compose --profile app ps --services --status running)
work=$(mktemp -d)
id=$(date +%s)
key=media/drill/$id/original
object=$(setting S3_ENDPOINT)/$(setting S3_BUCKET)/$key

step 'A customer with a file'
head -c 3000000 /dev/urandom >"$work/file"
s3 -T "$work/file" "$object"
sql "
  WITH t AS (INSERT INTO tenants (name, slug) VALUES ('Drill', 'drill-$id') RETURNING id),
  a AS (INSERT INTO media_assets (id, tenant_id, name, mime_type, size_bytes, status)
    SELECT gen_random_uuid(), id, 'Drill', 'image/png', 3000000, 'processing' FROM t RETURNING id, tenant_id)
  INSERT INTO media_files (tenant_id, asset_id, kind, object_key, mime_type, size_bytes, sha256,
    width, height)
  SELECT tenant_id, id, 'original', '$key', 'image/png', 3000000,
    '$(sha256sum <"$work/file" | cut -d' ' -f1)', 1, 1 FROM a"
deploy/backup.sh run
first=$(deploy/backup.sh list | tail -n 1)

step 'After that, the file is deleted and another customer arrives'
s3 -X DELETE "$object"
sql "DELETE FROM media_assets WHERE id IN (SELECT asset_id FROM media_files WHERE object_key = '$key')"
sql "INSERT INTO tenants (name, slug) VALUES ('Later', 'later-$id')"
sleep 1
deploy/backup.sh run

step 'Both backups are complete, and damage is noticed'
deploy/backup.sh check "$first"
deploy/backup.sh check
victim=$(find "$DIR" -type f -size +2900k | head -n 1)
cp "$victim" "$work/victim"
printf 'damage' | dd of="$victim" bs=1 seek=1000000 conv=notrunc status=none
if deploy/backup.sh check "$first"; then refuse 'a damaged file was not noticed'; fi
cp "$work/victim" "$victim"

step 'Everything is lost'
compose --profile app down --volumes
if [[ -n $(docker volume ls -q --filter name=dsignos_postgres_data) ]]; then refuse 'data left'; fi
[[ $running == *api* ]] && compose --profile app up -d --wait

step "Restore $first"
SECONDS=0
deploy/backup.sh restore "$first" <<<herstel
echo "Restored in $SECONDS seconds"
[[ $(sql "SELECT count(*) FROM tenants WHERE slug = 'drill-$id'") == 1 ]] || refuse 'customer is gone'
[[ $(sql "SELECT count(*) FROM tenants WHERE slug = 'later-$id'") == 0 ]] || refuse 'too new'
s3 -o "$work/restored" "$object"
cmp "$work/file" "$work/restored" || refuse 'the file is different'
rm -rf "$work"
echo 'DRILL PASSED'
