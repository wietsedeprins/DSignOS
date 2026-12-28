# Sprint 03 — Media library & processing

## Doel
Upload en beheer signage-media veilig.

## Taken
- MediaAsset model en S3-compatible storage adapter (MinIO lokaal).
- Presigned upload flow met tenant-scoped object keys.
- Validate MIME by content sniffing, not filename alone.
- Allowlist MVP: JPEG, PNG, WebP, MP4 (H.264 baseline).
- File-size limits, malware-scan integration interface, metadata extraction.
- SHA-256 checksum, dimensions, duration, thumbnail generation.
- Worker jobs for processing; retries and dead-letter handling.
- Media library UI with upload progress, search, tags, preview and delete/archive.
- Signed download URLs; no public bucket.
- Tests for spoofed MIME, duplicate asset, large file, interrupted upload.

## Acceptatie
- Upload -> processing -> ready flow.
- Asset tenant isolation proven.
- Original and derived files tracked.
