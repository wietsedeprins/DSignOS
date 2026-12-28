# Architecture Decision Records

## ADR-001 — Custom platform, not Xibo fork
Decision: build own product. Rationale: control over SaaS, rental and ad inventory model. Yodeck is a feature/UX reference only.

## ADR-002 — Modular monolith first
Decision: one API codebase with bounded modules. Rationale: lower operational complexity while product and usage are unknown.

## ADR-003 — Cloud control plane + local player data plane
Decision: cloud manages configuration; Pi handles cached playback locally. Rationale: internet outage must not interrupt playback.

## ADR-004 — Raspberry Pi 5 baseline
Decision: Pi 5 4GB for pilot. Rationale: adequate headroom for Chromium, agent and 1080p playback; validate each codec and 4K workload.

## ADR-005 — HTTPS polling for MVP player protocol
Decision: HTTPS polling/long-polling before MQTT. Rationale: simpler device authentication, firewall traversal and operational support. MQTT may be introduced if scale/latency warrants it.

## ADR-006 — Booked advertising only in MVP
Decision: pre-booked inventory, no programmatic auction. Rationale: simpler sales, moderation, billing and proof-of-play.

## ADR-007 — RustFS instead of MinIO for local object storage
Decision: local development uses RustFS; production still uses managed S3. Rationale: MinIO archived its community repository and withdrew its Docker Hub images in 2026, so `minio/minio` can no longer be pulled. RustFS is Apache-2.0 and S3-compatible. Verified in sprint 0: bucket creation, presigned upload and download, CORS restricted to the dashboard, and anonymous access refused. The apps use only the S3 API, so another server can replace it.

## ADR-008 — Published development ports on a regular network
Decision: the Compose `backend` network is not `internal`, and PostgreSQL, Redis and object storage publish ports on 127.0.0.1 only. Rationale: Docker does not publish ports of containers on an internal network, so apps and browsers on the host could not reach them. Production needs its own network design.

## ADR-009 — Shared server code in packages/server-kit
Decision: API and worker share configuration, connections, health checks and the error format through `packages/server-kit`. Rationale: both need identical behaviour, and `packages/contracts` must stay free of server dependencies because the dashboard uses it.
