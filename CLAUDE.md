# CLAUDE.md — DSignOS

## 1. Missie
Bouw DSignOS: een eigen, commercieel multi-tenant digital-signageplatform, functioneel geïnspireerd op de productcategorie en workflows van Yodeck. Gebruik Yodeck uitsluitend als functionele referentie. Kopieer geen broncode, UI-assets, teksten, private endpoints, merken of niet-openbare implementatiedetails.

## 2. Definitieve productkeuzes
- Doel: eigen gebruik + commercieel SaaS + scherm/playerverhuur.
- Hardware: Raspberry Pi.
- Software: volledig custom.
- Markt: horeca, restaurants, cafés, retail/winkels en evenementen.
- Advertenties van derden: ja, inclusief campagnes, targeting, boekingen, rapportage en proof-of-play.
- Startmarkt: België; architectuur klaar voor EU-uitbreiding.
- Offline playback: verplicht.
- Multi-tenancy: vanaf dag één.
- Ontwikkelomgeving: Docker Compose, Git, Claude Code.
- Player-baseline: Raspberry Pi 5 4GB, Raspberry Pi OS Lite 64-bit, Chromium kiosk + lokale player-agent.

## 3. Niet-onderhandelbare engineeringregels
1. Werk in kleine, reviewbare commits. Maak geen commit zonder tests.
2. Voor elke sprint: inspecteer repo, schrijf plan, implementeer, test, voer lint/typecheck uit, rapporteer.
3. Geen fake successen, geen placeholders die als werkende functionaliteit worden gepresenteerd.
4. Gebruik migrations; wijzig nooit bestaande productiedata via ad-hoc SQL.
5. Elke tenant-owned tabel bevat `tenant_id`; controleer tenanttoegang server-side bij elke query.
6. Nooit vertrouwen op `tenant_id` uit clientinput zonder membership-check.
7. Geen secrets in Git, logs, screenshots of fixtures.
8. Alle API-input wordt gevalideerd met DTO/schema-validatie.
9. Gebruik UTC voor opslag; bewaar IANA timezone per locatie/player voor planning.
10. Player moet laatste geldige content blijven afspelen zonder cloudverbinding.
11. Nieuwe playlist wordt pas actief na volledige download, checksumcontrole en atomische manifestwissel.
12. Advertenties moeten contractueel geboekt zijn; geen willekeurige third-party content.
13. Proof-of-play is een event met player, creative, campaign, start/eindtijd, resultaat en deduplicatie-ID.
14. GDPR: minimaliseer persoonsgegevens; geen gezichtsherkenning of persoonsprofilering in MVP.
15. Voeg geen dependency toe zonder reden, licentiecontrole en onderhoudsbeoordeling.

## 4. Voorgestelde stack
- Monorepo: pnpm workspaces + Turborepo (optioneel).
- Web: Next.js + TypeScript.
- API: NestJS + TypeScript + OpenAPI.
- Database: PostgreSQL.
- ORM: Prisma of Drizzle; kies één en blijf consistent. Voorkeur Prisma voor productiviteit, SQL migrations blijven leidend.
- Jobs: Redis + BullMQ.
- Object storage: S3-compatible (RustFS lokaal, zie ADR-007; managed S3 in productie).
- Realtime: WebSocket voor dashboard; player gebruikt HTTPS polling/long-polling in MVP. MQTT kan later toegevoegd worden.
- Player: TypeScript/Node local agent + Chromium kiosk renderer; SQLite lokale state/cache-index.
- Reverse proxy: Caddy.
- Observability: OpenTelemetry, Prometheus, Grafana en Loki in latere sprint.
- Tests: Vitest/Jest, Playwright, API integration tests.

## 5. Monorepo structuur
```text
apps/
  web/                 # Next.js dashboard/customer portal
  api/                 # NestJS REST API
  worker/              # BullMQ jobs: media processing, schedules, ads reports
  player-agent/        # Raspberry Pi local daemon
  player-renderer/     # HTML/Chromium signage renderer
packages/
  contracts/           # shared DTOs, schemas, API types
  scheduling/          # time zones, recurrence, precedence (ADR-027)
  server-kit/          # shared Nest modules for api and worker (ADR-009)
  ui/                  # shared dashboard components
  player-protocol/     # signed manifests and command contracts
database/
  schema.sql
  migrations/
deploy/
  docker-compose.yml
  .env.example
docs/
prompts/
```

## 6. API conventions
- Prefix `/api/v1`.
- JSON REST; OpenAPI generated and committed.
- UUID identifiers.
- Pagination: cursor-based for large collections.
- Idempotency-Key required for player event ingestion and billing mutations.
- Standard error envelope: `{ "error": { "code": "...", "message": "...", "requestId": "..." } }`.
- Authentication: secure HttpOnly session cookie for dashboard; short-lived access token + rotating refresh token.
- Player identity: one-time pairing code, then device credential; store only hash of long-lived player secret.
- Player manifest: signed, versioned JSON; content delivered through short-lived signed object URLs.

## 7. Tenant isolation
- Platform admin can access tenants only through explicit support mode.
- Support mode requires reason, expiry and immutable audit log.
- Tenant context resolved from authenticated membership, never from an arbitrary request body.
- Add PostgreSQL RLS after application authorization tests are in place; test cross-tenant access systematically.
- All background jobs carry tenant_id and re-check resource ownership.

## 8. Player requirements
- Boot to signage automatically.
- Watchdog restarts renderer/agent on failure.
- Download content in background with retry/backoff.
- Verify SHA-256 and expected file size.
- Keep current manifest until new package is complete.
- Offline playback for cached images/videos/layouts.
- Queue playback logs while offline; upload later with deduplication.
- NTP/time sync; retain last known time and timezone.
- Remote commands: refresh, reboot, screenshot, set volume, update player software (signed releases only).
- No public SSH; maintenance through VPN or authenticated support tunnel.
- MVP codec target: H.264 1080p; validate HEVC 4K on Pi 5 before enabling.

## 9. Advertising rules
- Campaigns, advertisers, creatives, placements, bookings and proof-of-play are separate entities.
- Target by tenant-approved screens, screen groups, location, date/time and format.
- Respect campaign caps, booked impressions/plays and fallback house content.
- Never let an advertiser upload executable HTML/JS into a player.
- Sanitize/scan uploads; enforce codec, duration, dimensions and file size.
- Report actual playback events; do not claim audience impressions unless measured by a validated method.
- MVP reporting metric = verified plays, not estimated viewers.

## 10. Definition of Done
- Acceptance criteria met.
- Unit + integration tests pass.
- Lint, typecheck and build pass.
- Tenant isolation tests pass for touched endpoints.
- Migration tested from empty DB and previous schema.
- Docs and `.env.example` updated.
- No secrets or TODOs that hide incomplete critical functionality.
- Claude reports changed files, commands run, results, risks and next steps.
- Create a Git commit only after user/project instruction permits it; show commit hash.

## 11. Workflow
At the beginning of each sprint:
1. Inspect repository and current branch/status.
2. Read this file and relevant docs.
3. Identify existing implementation; do not overwrite working code blindly.
4. Present concise plan and assumptions.
5. Implement only sprint scope.
6. Run tests and report exact outcomes.
7. Commit with conventional commit message if requested/authorized.

## 12. Security baseline
- TLS everywhere outside localhost.
- Argon2id password hashing.
- Rate-limit login, pairing, upload and player command endpoints.
- CSRF protection for cookie-authenticated mutations.
- Content Security Policy on dashboard and player renderer.
- Uploads stored outside web root and served via signed URLs.
- Secrets via environment/secret manager.
- Automated dependency and container scanning.
- Audit admin, billing, support-mode and player-command actions.
