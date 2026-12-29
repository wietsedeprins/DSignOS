#!/usr/bin/env bash
# Backs up DSignOS and puts a backup back. Needs only Docker. See docs/PILOT.md.
#
#   deploy/backup.sh run              make a backup
#   deploy/backup.sh list             show the backups
#   deploy/backup.sh check [name]     restore into a temporary database and read every file
#   deploy/backup.sh restore <name>   go back to that moment
#
# A backup holds the database and all media, encrypted with BACKUP_PASSWORD. It does not hold
# deploy/.env, which has that password: keep a copy of that file somewhere else.
set -euo pipefail
cd "$(dirname "$0")"

fail() {
  echo "backup: $*" >&2
  exit 1
}

# The last one counts, like for Docker Compose.
setting() {
  local value
  value=$(sed -n "s/^$1=//p" .env | tail -n 1 | tr -d '\r')
  value=${value#[\"\']}
  value=${value%[\"\']}
  echo "${value:-${2-}}"
}

[[ -f .env ]] || fail 'deploy/.env does not exist'
DIR=$(setting BACKUP_DIR)
PASSWORD=$(setting BACKUP_PASSWORD)
KEEP_DAYS=$(setting BACKUP_KEEP_DAYS 30)
[[ $DIR == /* ]] || fail 'set BACKUP_DIR in deploy/.env to a full path, preferably on another machine'
[[ -d $DIR && -w $DIR ]] || fail "$DIR does not exist, or this user cannot write there"
[[ -n $PASSWORD ]] || fail 'BACKUP_PASSWORD is missing in deploy/.env'
[[ $KEEP_DAYS =~ ^[1-9][0-9]*$ ]] || fail 'BACKUP_KEEP_DAYS must be a number of days'

RCLONE=rclone/rclone:1.71
compose() { docker compose --env-file .env "$@"; }
NETWORK=$(setting COMPOSE_PROJECT_NAME dsignos)_backend

# Through the environment and not as arguments, because everybody on this machine can see those.
export RCLONE_CONFIG_MEDIA_TYPE=s3 RCLONE_CONFIG_MEDIA_PROVIDER=Other
export RCLONE_CONFIG_MEDIA_ENDPOINT RCLONE_CONFIG_MEDIA_REGION
export RCLONE_CONFIG_MEDIA_ACCESS_KEY_ID RCLONE_CONFIG_MEDIA_SECRET_ACCESS_KEY
RCLONE_CONFIG_MEDIA_ENDPOINT=http://storage:9000
RCLONE_CONFIG_MEDIA_REGION=$(setting S3_REGION eu-west-1)
RCLONE_CONFIG_MEDIA_ACCESS_KEY_ID=$(setting S3_ACCESS_KEY)
RCLONE_CONFIG_MEDIA_SECRET_ACCESS_KEY=$(setting S3_SECRET_KEY)
export RCLONE_CONFIG_SAFE_TYPE=crypt RCLONE_CONFIG_SAFE_REMOTE=/backup RCLONE_CONFIG_SAFE_PASSWORD
RCLONE_CONFIG_SAFE_PASSWORD=$(docker run --rm -i "$RCLONE" obscure - <<<"$PASSWORD")
BUCKET=media:$(setting S3_BUCKET dsignos-media)

rclone() {
  local names=() name
  for name in "${!RCLONE_CONFIG_@}"; do names+=(-e "$name"); done
  docker run --rm -i --user "$(id -u):$(id -g)" --network "$NETWORK" -v "$DIR:/backup" \
    "${names[@]}" "$RCLONE" --config /dev/null --log-level ERROR "$@"
}

# Runs a PostgreSQL tool inside the database container, with the right user.
# shellcheck disable=SC2016 # The container fills in the user.
postgres() { compose exec -T postgres sh -c 'exec "$0" -U "$POSTGRES_USER" "$@"' "$@"; }
sql() { postgres psql -v ON_ERROR_STOP=1 -qtAX -d "$1" -c "$2"; }

LIVE=$(setting POSTGRES_DB dsignos)

backups() { rclone lsf safe:database --include '*.dump' | sed 's/\.dump$//' | sort; }

# The runs that moved deleted files aside.
removals() { rclone lsf safe:removed --dirs-only | tr -d /; }

require_backup() {
  [[ $1 =~ ^[0-9]{8}T[0-9]{6}Z$ ]] || fail "$1 is not the name of a backup"
  backups | grep -qx "$1" || fail "there is no backup $1, see: deploy/backup.sh list"
}

# One at a time: two runs would remove files from under each other.
lock() {
  exec 9>"$DIR/.lock"
  flock -n 9 || fail 'another backup or restore is busy'
}

run() {
  lock
  local name cutoff old
  name=$(date -u +%Y%m%dT%H%M%SZ)
  rclone mkdir safe:database
  rclone mkdir safe:media
  rclone mkdir safe:removed

  # The database first. A file that is added after this is one too many, and never one too few.
  postgres pg_dump -Fc "$LIVE" | rclone rcat "safe:database/$name.partial"
  # Files never change after they are stored. One that was deleted moves to removed/, for the
  # older backups that still need it. Uploads that were not checked yet are left out.
  rclone sync "$BUCKET" safe:media --exclude '/uploads/**' --use-server-modtime \
    --backup-dir "safe:removed/$name"
  # Only now it is complete.
  rclone moveto "safe:database/$name.partial" "safe:database/$name.dump"

  cutoff=$(date -u -d "$KEEP_DAYS days ago" +%Y%m%dT%H%M%SZ)
  rclone delete safe:database --include '*.partial'
  for old in $(backups); do
    [[ $old < $cutoff ]] && rclone deletefile "safe:database/$old.dump"
  done
  for old in $(removals); do
    [[ $old < $cutoff ]] && rclone purge "safe:removed/$old"
  done
  echo "Backup $name is complete"

  local ping
  ping=$(setting BACKUP_PING_URL)
  if [[ -n $ping ]]; then curl -fsS -m 20 --retry 3 -o /dev/null "$ping"; fi
}

# Puts the database of a backup into a new, empty database.
load_database() {
  rclone cat "safe:database/$1.dump" | postgres pg_restore --exit-on-error --no-owner -d "$2"
}

# Where the files are that belong to a backup: the current ones and those that were removed since.
places() {
  echo safe:media
  local removed
  for removed in $(removals); do
    [[ $removed < $1 ]] || echo "safe:removed/$removed"
  done
}

check() {
  lock
  local name=${1:-$(backups | tail -n 1)} place missing
  [[ -n $name ]] || fail 'there is no backup yet'
  require_backup "$name"
  # Not local, because the trap runs when this function is over.
  WORK=$(mktemp -d)
  CHECK=dsignos_check_$$
  trap 'rm -rf "$WORK"; postgres dropdb --if-exists --force "$CHECK"' EXIT

  postgres createdb "$CHECK"
  load_database "$name" "$CHECK"
  sql "$CHECK" "SELECT size_bytes || ';' || object_key FROM media_files" | sort >"$WORK/needed"
  for place in $(places "$name"); do
    rclone lsf -R --files-only --format sp "$place" >>"$WORK/found"
    # Decrypting shows whether a file is still what was stored.
    rclone cat "$place" >/dev/null || fail "a file in $place is damaged"
  done
  missing=$(comm -23 "$WORK/needed" <(sort -u "$WORK/found"))
  [[ -z $missing ]] || fail "backup $name misses files or has them in another size:"$'\n'"$missing"
  echo "Backup $name is good: $(sql "$CHECK" 'SELECT count(*) FROM tenants') customers," \
    "$(sql "$CHECK" 'SELECT count(*) FROM players') players, $(wc -l <"$WORK/needed") media files"
}

restore() {
  local name=${1:-} answer fresh old running place
  [[ -n $name ]] || fail 'say which backup, see: deploy/backup.sh list'
  lock
  # The answer below is for this script. Docker would take it otherwise.
  exec 3<&0 </dev/null
  compose up -d --wait postgres storage
  compose run --rm -T storage-init
  require_backup "$name"

  echo "This puts DSignOS back to $name (UTC). Everything that changed since then is gone."
  read -rp 'Type "herstel" to go on: ' answer <&3 || true
  [[ $answer == herstel ]] || fail 'nothing was changed'

  running=$(compose --profile app ps --services --status running | grep -xE 'api|worker' || true)
  fresh=dsignos_new_$(date -u +%s)
  old=${LIVE}_before_$(date -u +%Y%m%d%H%M%S)
  postgres createdb "$fresh"
  # While this runs, and if it fails, DSignOS keeps working as it did.
  if ! load_database "$name" "$fresh"; then
    postgres dropdb --force "$fresh"
    fail 'the database could not be loaded, so nothing was changed'
  fi
  # Adds what is missing and deletes nothing, so that a second thought is still possible.
  for place in $(places "$name"); do rclone copy "$place" "$BUCKET" --size-only; done

  if [[ -n $running ]]; then
    # shellcheck disable=SC2086
    compose --profile app stop $running
  fi
  sql postgres "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$LIVE'" >/dev/null
  sql postgres "ALTER DATABASE \"$LIVE\" RENAME TO \"$old\""
  sql postgres "ALTER DATABASE \"$fresh\" RENAME TO \"$LIVE\""
  # Also brings an older backup up to date with this version of DSignOS.
  if [[ -n $running ]]; then compose --profile app up -d --wait; fi

  echo "DSignOS is back at $name. The database from before is still there as $old."
  echo "Remove it when all is well: docker compose exec postgres sh -c 'dropdb -U \"\$POSTGRES_USER\" $old'"
}

case ${1:-} in
  run) run ;;
  list) backups ;;
  check) check "${2:-}" ;;
  restore) restore "${2:-}" ;;
  *) fail 'use: deploy/backup.sh run | list | check [name] | restore <name>' ;;
esac
