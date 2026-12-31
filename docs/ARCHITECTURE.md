# DSignOS — Technische architectuur

## 1. Productmodules
1. Identity & access: platform admins, tenant owners, tenant staff, advertisers.
2. Tenants & locations: organisaties, vestigingen, eventlocaties en tijdelijke locaties.
3. Players & screens: device pairing, status, groepen, remote commands.
4. Media: upload, metadata, transcoding, thumbnails, checksum en object storage.
5. Content: playlists, playlist-items, layouts met zones, tekst en vormen, sjablonen, huisstijl en apps. Daarnaast de catalogus: categorieën, producten en acties.
6. Scheduling: tijdschema's, uitzonderingen, timezone en prioriteiten.
7. Publishing: versiebeheer, signed manifests, rollout en rollback.
8. Player telemetry: heartbeat, errors, screenshots en playback events.
9. Advertising: advertisers, campaigns, creatives, inventory, bookings, pacing en proof-of-play.
10. Commercial: plans, subscriptions, invoices, payments en rental contracts (gefaseerd).
11. Audit & support: support mode met reden en audit trail.

## 2. Logical architecture
Dashboard (Next.js)
  -> API Gateway / NestJS REST API
     -> PostgreSQL (transactional source of truth)
     -> Redis/BullMQ (jobs and cache)
     -> S3 (media objects; RustFS locally)
     -> WebSocket gateway (dashboard notifications)
     -> Worker (transcode, package, schedule, reporting)
        -> Gotenberg (Office files to PDF, without a way out, ADR-071)
Player:
  Raspberry Pi OS -> systemd player-agent -> local SQLite/cache
                 -> Chromium kiosk renderer -> HDMI display
  Agent <-> HTTPS API: pairing, heartbeat, manifest, commands, playback logs
  Agent -> signed object URLs -> media download/cache

## 3. Architectural principles
- API-first; dashboard and player use documented contracts.
- Cloud control plane, local playback data plane.
- PostgreSQL is source of truth; Redis is disposable.
- Media binary files never stored in PostgreSQL.
- Tenant isolation enforced in service layer and database constraints.
- Offline-first player; cloud outage does not stop cached content.
- Versioned manifests and atomic activation.
- Idempotent event ingestion.
- Start as modular monolith; split services only when scale or team boundaries justify it.

## 4. Deployment topology
Development: Docker Compose on Mac/Linux.
Production: managed VPS/cloud in EU region, Docker images, managed PostgreSQL or hardened PostgreSQL cluster, Redis, S3-compatible object storage, Caddy/Traefik, backups and monitoring.
Player devices are not part of cloud Docker Compose; they run a dedicated OS image and systemd services.

## 5. Raspberry Pi hardware baseline
Recommended MVP:
- Raspberry Pi 5 4GB.
- Active cooler or ventilated enclosure.
- Ethernet preferred; Wi-Fi fallback.
- High-endurance microSD for pilot; NVMe SSD for intensive 24/7 deployments.
- Official/quality USB-C PSU or compatible PoE+ HAT and PoE switch.
- HDMI cable, secure mounting and tamper-resistant enclosure.
Pi 5 supports dual 4Kp60 display output and 4Kp60 HEVC decode according to Raspberry Pi product brief. This does not guarantee every browser codec/rendering path is accelerated; benchmark the actual player stack.
Start with 1080p H.264 and support 4K HEVC only after device-level tests.

## 6. Player lifecycle
1. Device boots; systemd starts agent.
2. Agent obtains time sync and validates device identity.
3. Unpaired device displays short pairing code.
4. Tenant admin creates the player in the dashboard, assigns its location and enters the code there.
5. API issues device credentials; device stores secret securely with filesystem permissions.
6. Agent fetches signed manifest.
7. Agent downloads missing assets to staging cache.
8. Agent verifies SHA-256 and byte size.
9. Agent atomically activates manifest.
10. Renderer plays assigned layout/playlist.
11. Agent sends heartbeat and playback logs; queues events offline.
12. On new manifest, repeat download/verify/activate.

## 7. Manifest contract
The schema is in `packages/player-protocol/src/manifest.ts`, the reasons in ADR-031 and ADR-032.
```json
{
  "schemaVersion": 1,
  "version": 42,
  "issuedAt": "2026-01-01T10:00:00.000Z",
  "playerId": "uuid",
  "timezone": "Europe/Brussels",
  "program": [
    {"id": "uuid", "level": "schedule", "priority": 0, "createdAt": "...", "rule": {}, "content": {"type": "playlist", "id": "uuid"}}
  ],
  "playlists": {"uuid": {"items": []}},
  "layouts": {},
  "apps": {"uuid": {"type": "clock", "settings": {}}},
  "ads": []
}
```
It travels as text with an Ed25519 signature over exactly that text, and separately a short-lived signed address per file. `ads` holds the bookings for the places (`adSlots`) in the playlists, and is left out when there are none (ADR-044). `apps` holds the apps in the playlists and layouts; what the server fetches for them, such as the weather, travels apart (ADR-056), and so do the products of a menu (ADR-060). `music` holds the sound files of the apps with own music (ADR-077). `pictures` holds the photos of catalogues and albums, `triggers` the buttons and sensors, and `sync` how this player plays along with its group (ADR-079 to ADR-083). `device` holds the opening hours and everything else about the television and the device, and counts before the files are here (ADR-093). `more` in a playlist and `limitedZones` in a layout hold what players before 0.11 do not know (ADR-062, ADR-063). The player never trusts a manifest merely because it arrived over HTTPS.

## 8. Scheduling precedence
1. Emergency takeover (authorized tenant/platform role).
2. Takeover, by somebody who may plan (ADR-065).
3. Active scheduled layout or playlist.
4. Default content of the screen, then of its group.
5. Tenant fallback content.

Booked campaigns are not a level: they play in the places that a playlist has for them (ADR-043).

Tie-break by explicit priority, then the newest, then the id. Schedules store UTC timestamps and their own IANA timezone (ADR-028). `@dsignos/scheduling` implements this order for the API, the dashboard and the player (ADR-027).

## 9. Suggested API endpoints
- POST `/api/v1/auth/login`
- GET/POST `/api/v1/tenants`
- GET/POST `/api/v1/locations`
- POST `/api/v1/players/pairing-codes` (device)
- POST `/api/v1/players/:id/pair` (dashboard)
- POST `/api/v1/players/heartbeat` (the answer carries waiting commands)
- POST `/api/v1/players/credential`
- GET `/api/v1/players/manifest` (device)
- GET `/api/v1/players/app-data` (device)
- GET `/api/v1/players/time` (device, for screens in sync)
- POST `/api/v1/players/events/playback` (device)
- POST `/api/v1/players/commands/:id/ack`
- PUT `/api/v1/players/commands/:id/screenshot` (device)
- POST `/api/v1/players/:id/commands` and `/api/v1/screen-groups/:id/commands` (dashboard)
- GET `/api/v1/players/:id/versions`, POST/DELETE `/api/v1/players/:id/rollback`
- GET `/api/v1/players/:id/measurements`
- GET/PUT `/api/v1/outage-settings`
- CRUD `/api/v1/media`, with POST `/api/v1/media/:id/complete` after an upload
- POST `/api/v1/media/move`, CRUD `/api/v1/media-folders`
- GET `/api/v1/photos`, POST `/api/v1/photos/import`
- GET/PUT `/api/v1/brand`
- CRUD `/api/v1/apps`, with POST `/api/v1/apps/:id/publish`
- GET `/api/v1/catalog`, CRUD `/api/v1/catalog/categories`, `/products` and `/promotions`, PUT `/api/v1/catalog/products/:id/sold-out`, POST `/api/v1/catalog/import` and `/api/v1/catalog/publish`
- CRUD `/api/v1/playlists`, with POST `/api/v1/playlists/:id/publish`
- CRUD `/api/v1/layouts`, with POST `/api/v1/layouts/:id/publish` and `/copy`
- CRUD `/api/v1/schedules`
- POST `/api/v1/schedules/check` (warnings before saving)
- GET `/api/v1/schedules/calendar`
- GET `/api/v1/players/:id/program` (what plays when)
- GET/PUT `/api/v1/default-content`
- CRUD `/api/v1/triggers` (buttons and sensors)
- CRUD `/api/v1/moments` (hours with another volume or HDMI input)
- CRUD `/api/v1/screen-groups`, also for playing in sync and video walls
- CRUD `/api/v1/ad-placements`
- CRUD `/api/v1/advertisers`, with PUT `/api/v1/advertisers/:id/status`
- CRUD `/api/v1/ad-campaigns`, with POST `/api/v1/ad-campaigns/:id/steps` (submit, approve, reject, pause, resume)
- `/api/v1/ad-campaigns/:id/creatives` and `/api/v1/ad-campaigns/:id/bookings`
- GET `/api/v1/ai`, POST `/api/v1/ai/layouts` and `/api/v1/ai/texts` (proposals, nothing is saved)
- GET/POST `/api/v1/api-keys`, DELETE `/api/v1/api-keys/:id`
- POST `/api/v1/mcp` (assistants, with a key; see ADR-086)
- GET `/api/v1/platform/ai-usage`
- GET `/api/v1/reports/proof-of-play`, and `/api/v1/reports/proof-of-play/export` for CSV

## 10. MVP non-goals
- AI audience analytics or facial recognition.
- Complex interactive touch experiences.
- Live TV/HDMI capture.
- Guaranteed 4K playback for every format.
- Full accounting suite.
- Automatic ad-marketplace bidding.
- Multi-region active-active deployment.
