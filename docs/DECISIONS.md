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

## ADR-010 — Prisma 7, with the SQL migrations leading
Decision: Prisma ORM 7 (pinned), in the workspace package `database/`. Migrations are SQL files in `database/migrations`; CHECK constraints and triggers exist only there. Each sprint moves the tables it needs out of `schema.sql`. Rationale: the masterplan prefers Prisma. Version 8 is a rewrite that was released days before this sprint, and version 7 keeps getting fixes for 18 months after it. Licence Apache-2.0. The command line pins vulnerable versions of `effect` and `mysql2`, so `pnpm-workspace.yaml` overrides them.

## ADR-011 — Login sessions in PostgreSQL with opaque tokens
Decision: a 15-minute access token and a single-use refresh token (7 days, at most 30 days per login), both random, in HttpOnly SameSite=Strict cookies, and stored only as SHA-256 hashes. Reusing an old refresh token ends the session, except within 10 seconds, because two browser tabs can refresh at once. Rationale: every request needs a membership lookup anyway, so a JWT would save nothing and could not be revoked at once. Cross-site requests are refused by comparing the Origin header with `WEB_ORIGIN`.

## ADR-012 — Tenant context through the X-Tenant-Id header
Decision: the client names the tenant in a header, and AccessGuard accepts it only after finding the user's membership or an active support session. Rationale: one person can belong to several tenants and work on them in separate tabs. A tenant id in a body is rejected. Every route must declare its access; a route that does not is refused, and a test checks this.

## ADR-013 — Support mode
Decision: platform staff reach tenant data only through a support session with a reason, for 5 to 240 minutes, tied to one login. Every request in it is written to the audit log of the tenant, which the customer can read. A platform admin gets the permissions of a tenant admin except managing members, so that nobody can make themselves a permanent member. A support agent can only read.

## ADR-014 — Changes to the starter schema
Decision: `audit_logs` has no foreign keys and a trigger refuses changes, so an entry outlives the user or tenant it is about; it holds ids and no names or addresses. `actor_player_id` follows with players in sprint 2, and `users.mfa_enabled` with MFA itself. New tables: `sessions`, `refresh_tokens`, `password_reset_tokens`, `support_sessions`.

## ADR-015 — Dependencies added in sprint 1
`@node-rs/argon2` (MIT, prebuilt binaries, no install script) hashes passwords; Node has Argon2 built in only from version 24.7 and the repository still supports 22. `nodemailer` (MIT-0, no dependencies) sends mail over SMTP, so any mail provider fits. Mailpit (MIT) catches mail during development.

## ADR-016 — Dashboard screens call the API from the browser
Decision: the management screens are client components that call `/api/v1` with the session cookies; the tenant id is in the page address and goes along as `X-Tenant-Id`. What a role may do comes from the permissions in `packages/contracts`, and only decides what is shown: the API stays the authority. Rationale: the API sets and rotates the session cookies, which a server component cannot pass on during rendering, and two customers can be open in two tabs.

## ADR-017 — Playwright for browser tests
Decision: `@playwright/test` (Apache-2.0, maintained by Microsoft, development only, pinned) tests the management screens against the real API, database and test mailbox, also in CI. Rationale: the masterplan names Playwright, and access per role across screens cannot be checked with unit tests alone.

## ADR-018 — The screen shows the pairing code, one credential per device
Decision (by Wietse, 2026-12-28): the device shows a code and an admin enters it in the dashboard, so no keyboard or setup file is needed at the screen. This replaces the opposite direction from the sprint 2 assignment, which was in the first version. The device gets its own random credential together with the code, and that starts to work when the code is entered. The answer to the entering person holds no secret, and nothing is lost if the device misses a reply. A code has 8 characters, works once and for 15 minutes; only SHA-256 hashes are stored. There is no secret that devices share. Pairing again shuts out the previous device at once. `pairing_requests` has no `tenant_id`, because a waiting device belongs to nobody yet; the row is deleted when the code is used.

## ADR-019 — Rotating without locking a device out
Decision: a device asks for a new credential after 30 days, and the old one stays valid until the new one is first used. Rationale: if the answer got lost after an immediate switch, somebody would have to visit the screen. Revoking is immediate.

## ADR-020 — Heartbeat with replay protection, and commands in its answer
Decision: a heartbeat counts only when it is newer than the last one and at most 5 minutes off the server clock. Commands travel in the answer, so there is one request to poll and authorize. A command expires after 15 minutes, so that a screen that comes back online does not restart because of an old request. Only the last heartbeat is kept, on the player; history with a retention period follows with the graphs in sprint 6.

## ADR-021 — Changes to the starter schema for players
Decision: online and offline follow from the last heartbeat instead of a stored status. Credentials have their own table, because two can be valid during rotation. The timezone comes from the location, or from the tenant without one. A location with players cannot be deleted; deleting a screen group leaves its players without a group. Left out until a sprint needs them: orientation, resolution, serial number, manifest version, and the public IP address, which is personal data without a purpose here. `audit_logs.actor_player_id` names a player that acted itself.

## ADR-022 — Uploads go to storage directly, and are checked before use
Decision: the browser sends a file with a signed address straight to `uploads/<tenant>/<id>`; type and size are part of the signature. The worker checks its own copy and writes exactly those bytes to `media/<tenant>/<id>/`, where no signed upload address exists. Rationale: an upload address stays valid for 15 minutes, so a file could otherwise be replaced after the check. `S3_PUBLIC_ENDPOINT` is the address that browsers and players use. In production, let storage expire `uploads/` after two days as a safety net. Download addresses work for 15 to 30 minutes and stay the same within a quarter of an hour, so browsers can cache.

## ADR-023 — What media is accepted
Decision: JPEG, PNG, WebP and MP4, recognised by content. Video must be H.264 (Baseline, Main or High, 8-bit 4:2:0) with AAC, MP3 or no sound, up to 1080p, 60 fps and one hour. The assignment says "H.264 baseline"; that is read as the basic codec and not only the Baseline profile, because nearly all software exports Main or High. Nothing is transcoded: a file outside the limits is rejected with the reason. The same file twice within a tenant is refused; between tenants nothing is compared or revealed.

## ADR-024 — BullMQ, with the database as the truth
Decision: BullMQ runs the jobs. The status in PostgreSQL says what must happen, and maintenance every five minutes queues again what Redis lost. After four attempts media gets status `failed` and its job stays in the failed set for a week, which together are the dead letters. Deleting hides media at once; the worker removes the files and then the row. Unfinished uploads are removed after a day, rejected and failed media after 30 days. A foreign key does not stop a change of status, so deleting first checks whether a playlist, a layout or a published version uses the media (ADR-029).

## ADR-025 — Virus scanner behind an interface
Decision: the worker calls a `MalwareScanner`, with an implementation for ClamAV that is used when `CLAMD_URL` is set. Without it, media is stored and shown as not scanned. ClamAV is not in the development stack because it needs over 1 GB of memory.

## ADR-026 — Dependencies added in sprint 3
`bullmq` (MIT, named in the masterplan), `@aws-sdk/s3-request-presigner` (Apache-2.0, same source as the S3 client), `sharp` (Apache-2.0, with prebuilt libvips under LGPL-3.0; Next.js already installs it) for images, and the programs `ffmpeg` and `ffprobe` (GPL builds, run as separate processes) for video.

## ADR-027 — One package decides what plays
Decision: `@dsignos/scheduling` holds time zones, recurrence and precedence. It has no dependencies and does no I/O, so the API, the calendar in the dashboard and the offline player (sprint 5) reach the same answer.
Order: emergency, then schedule, then the default of the player, then the default of its group, then the fallback of the tenant. Within a level: priority (low, normal, high), then the newest, then the id. Booked campaigns join in sprint 7.

## ADR-028 — A schedule has its own time zone
Decision: a schedule stores its first start and end in UTC, its IANA time zone and its weekdays. Repeats keep their clock time when daylight saving changes. A start or end in the skipped hour moves to the moment of the change; one in the repeated hour takes the first of the two. A first start or end typed in the skipped hour is refused.
This differs from the original architecture, which used the time zone of the player. One schedule can target screens in several zones, and one moment is easier to show in a calendar and to check for overlap. The dashboard warns when the clock of a screen differs. Revisit when customers have locations in several countries.
Repeats are weekly on chosen weekdays, with an optional last day. An exception is a second schedule with a higher priority.

## ADR-029 — Drafts and immutable versions
Decision: playlists and layouts are drafts. Publishing adds a row with a JSON snapshot to `playlist_versions` or `layout_versions`. Triggers refuse to change or remove such a row; it goes only together with its playlist or layout. Schedules refer to a playlist or layout, and screens get its latest version.
A layout snapshot names its playlists by id, so publishing a playlist also changes the layouts that show it. The signed manifest of sprint 5 is what freezes everything together.
Media in a draft or in the latest version, and playlists or layouts that are in use, cannot be deleted. Row locks keep a simultaneous change from getting past that check.
Schedules have no draft: they apply when saved, and can be switched off. Only published content can be planned.

## ADR-030 — Limits of the scheduler MVP
Decision: only playlists and layouts can be planned; a single image is a playlist with one item. The only app for a zone is a clock (until ADR-055). An emergency needs the permission `emergency:manage`, which owners and admins have and editors do not. Overlap is a warning and not an error, because ADR-027 always gives one answer.
Sprint 4 added no external dependencies: the calendar and the layout editor are our own components.

## ADR-031 — A manifest per player, signed with Ed25519
Decision: sprint 6 lists the manifest builder, but a player cannot play without one, so its core was built in sprint 5. Status per player in the dashboard, rollback and screenshots stay in sprint 6.
A manifest holds the whole plan of a player, not one timeline: all schedules and defaults that may apply, with the playlists and layouts frozen in it. The player decides offline with `@dsignos/scheduling` (ADR-027). The API signs the exact text, so there is no difference of opinion about how JSON is written. Download addresses are outside the signature, because they change and the manifest already says which hash a file must have.
A new version is stored only when the content differs. The last 20 per player are kept. The version only goes up; after restoring a back-up it jumps past the version that the player reports.

## ADR-032 — The signing key comes from one secret
Decision: `MANIFEST_SIGNING_SECRET` in the environment of the API, from which the key is derived with HKDF. The player receives the public key while pairing and trusts only that one. This protects against somebody who can change answers or storage, not against somebody who has taken over the API itself. Changing the secret means pairing every player again. A key that can be replaced step by step, in a key management service, is needed before large numbers of players are in use.

## ADR-033 — Playback events are a record of the past
Decision: `playback_events` has the tenant, the player and the event id as its key, and no foreign keys to player or media: a report must stay correct after those are deleted. The device sends at most 100 at a time with an `Idempotency-Key`. An event is refused when it lies in the future; an old one is accepted, because a player can be offline for weeks. There is no retention period yet; sprint 7 decides that together with the reports. The table holds no personal data.

## ADR-034 — Node.js with its own SQLite, in one file
Decision: the agent runs on Node.js 24 and uses the built-in `node:sqlite`, bundled into one file. No package has to be compiled or installed on the device. Node calls this module a release candidate, so the installer pins one version of Node.js with its checksum. Sprint 5 added no external dependencies to the repository. The installer adds `cage` (MIT) and `chromium` (BSD) from Raspberry Pi OS.

## ADR-035 — The browser is a separate service with its own user
Decision: Chromium runs in `cage` as `dsignos-screen`, the agent as `dsignos-agent`. A fault in the browser therefore gives no access to the credential. The page only loads from the device itself, and its Content Security Policy allows no other address. Content is only images and video, never HTML from a customer.

## ADR-036 — Playing on is more important than being up to date
Decision: without a connection, without access, or with a manifest that cannot be used, the last good content keeps playing. After losing access, a new code appears in the corner instead of over the content. The consequence is that a stolen or revoked player keeps showing what it already has. When the device is paired as another player, the old content is removed.

## ADR-037 — Going back means freezing old contents under a new number
Decision: a rollback copies the contents of one of the last 20 manifests of a player into `player_holds`. The player gets them as a new, higher version, because it refuses lower ones: a recorded old manifest must never work again. It stays until somebody ends it; publications and changes to the planning wait. Emergencies always come from the current planning, and one from the old version never returns. Media of a held version cannot be deleted. A rollback is per player, not per playlist: publishing an earlier version of one playlist again is something else, and does not exist yet.

## ADR-038 — The page draws its own screenshot
Decision: the renderer draws its media, zones, clock and messages on a canvas and the agent uploads the JPEG. It needs no extra package or access to the compositor, and works in `pnpm player:dev` too. The price: it shows what the page should look like, not what the television receives, and new kinds of content must be added to `screenshot.ts`. The API only accepts a picture as the answer to a waiting command, of at most 2 MB, and keeps one per player.

## ADR-039 — Volume belongs to the player
Decision: `set_volume` sets the volume of the videos in the page, and the device remembers it. HDMI on a Pi has no volume of its own, and controlling a television needs HDMI-CEC, which differs per brand. A new choice replaces one that is still waiting.

## ADR-040 — Outages: one long one instead of many short ones
Decision: the worker looks every minute, without the job queue, because outages matter just as much when Redis is away. An outage starts when a player is silent for longer than the customer chose (10 minutes unless changed), and ends only after 5 minutes online without a break. A customer gets at most one mail per 15 minutes, with everything that changed. What is over before it was mailed is not mailed. All claims are in the database, so several workers do no harm; when a worker stops between claiming and sending, that one mail is lost.
The API writes every 20 seconds that it is there (`service_uptime`). Silence only counts while the API was up, or maintenance would look like an outage of every screen. This also means that nobody gets a mail when DSignOS itself is down: that needs monitoring from outside.
Owners get the mails unless changed. Settings are per customer, with a switch per player.

## ADR-041 — One measurement per five minutes
Decision: of the heartbeats, the first in every five minutes is stored in `player_measurements` for 30 days: about 8,600 small rows per player. Longer periods are combined when they are read, with the highest temperature and the lowest signal, so that a peak does not disappear. The graphs are our own SVG component. Sprint 6 added no external dependencies; `nodemailer` moved from the API to `packages/server-kit`, because the worker sends mail too.

## ADR-042 — Every customer sells and approves its own advertisements
Decision: advertisers, campaigns and bookings belong to one tenant. The platform takes no share of the revenue and approves nothing, so the masterplan's revenue share and platform approval are left out. Decided by the product owner on 2026-12-29. Editors prepare campaigns; only owners and admins have `ads:approve`. A platform admin in support mode never has it.
A campaign, its advertiser and every image or video each need approval, and each can be withdrawn. Somebody with `ads:approve` approves an advertiser by adding it. Media is never approved by accident together with a campaign. Bookings of an approved campaign can only be changed by somebody who may approve, and a change to a submitted campaign makes it a draft again.

## ADR-043 — A place in a playlist, not a level in the schedule
Decision: this replaces the remark in ADR-027 that campaigns join the order of precedence. A customer puts a named place between its own items. An advertisement never takes over a screen, so opening hours, layouts and schedules keep working. An empty place is skipped and the playlist itself is the fallback, which is why a playlist needs at least one image or video of the customer. During an emergency there are no advertisements.
In a published playlist the places are a separate list (`adSlots`). Players older than 0.7 do not read it and simply play the rest.

## ADR-044 — The player chooses the advertisement, the API divides the plays
Decision: the manifest holds every approved booking that a screen may show, with its files, hours and limits. Shortly before a place has its turn, the page asks the agent, which picks the booking that waited longest. So everything works offline.
A total for several screens cannot be counted offline. The API therefore divides what is left over the screens that take part, and a player spreads its share evenly over the booked hours. The division happens again only when a screen comes or goes, or when the number changes, because every other share is a new manifest. Consequences: when a screen stays off, its share is not played by others; it is made up for only when the screen comes back. A screen that joins while another is offline can cause some plays too many, until that one has reported. A booking always fits in its hours from start to end.
A rollback (ADR-037) never brings old advertisements back: they always come from what is approved now. A screen that is offline cannot hear about a withdrawal, and goes on until it has a connection or the booking ends.

## ADR-045 — A verified play is a completed one
Decision: only an advertisement that was shown from start to end counts, for the report and for the limits. Interrupted and failed ones are shown separately. Reports never speak of impressions or viewers. An event keeps the location of the screen at the time it arrived. What has been played cannot be deleted, only stopped, so that the report keeps its names.
The report is a page and a CSV file, with semicolons and a byte order mark for Excel in Belgium. Text that a spreadsheet would run as a formula gets an apostrophe in front.
Not included: prices, invoices, a PDF, a portal for advertisers, a forecast of how often a booking can play, and a warning for overbooking.

## ADR-046 — Playback events: 90 days, and 2 years for advertisements
Decision: this completes ADR-033. The worker removes events of the customer's own content after 90 days, because those only help to find faults. Events of advertisements stay for 2 years, as proof for an invoice after the longest booking of one year. Sprint 7 added no external dependencies.

## ADR-047 — Staff log in with a second step
Decision: everybody with a platform role needs a code from an authenticator app (TOTP, RFC 6238) before any platform route or support mode opens. Other users may switch it on. A code works once. The key is encrypted with `MFA_SECRET_KEY`, ten recovery codes are stored as hashes, and a password reset does not get around it. Who loses both the phone and the codes needs `reset-mfa` on the server. TOTP and its QR code are used instead of passkeys, because they work on an address without a public certificate, such as the pilot server. New dependency: `uqr` (MIT, no dependencies of its own), which draws the QR code in the browser, so that the key goes nowhere else.

## ADR-048 — Mollie makes the invoice, DSignOS decides what is on it
Decision: the product owner chose Mollie on 2026-12-29. Companies in Belgium must send each other structured invoices through Peppol since 1 January 2026, so a PDF of our own would not be a valid invoice. The Sales Invoices API of Mollie numbers the invoice, delivers it through Peppol and by mail, makes the PDF and takes the payment. That leaves one series of numbers, which is Mollie's; DSignOS has no numbering of its own. Credit notes are made in Mollie, and DSignOS takes over the status.
All of this is behind `InvoiceProvider` in `packages/billing`. The adapter uses `fetch`: the SDK of Mollie would be a large dependency for three requests.
The worker asks Mollie for the state of open invoices every ten minutes and there is no webhook. So no address has to be open to the internet, and nobody can pretend that something was paid. When an answer never came, DSignOS looks for the invoice by our own id before it allows sending again.
Not included: customers outside Belgium and other VAT rates than 21%. Automatic collection and reminders came later, see ADR-089 to ADR-091. The accountant must approve the VAT treatment, the texts and the numbering before the first real invoice.

## ADR-049 — Billing per month, in advance, for paired screens
Decision: a subscription (price per screen) and rented hardware (price per piece) are separate contracts, both in whole months in Belgian time. On the first day the worker counts the screens that belong to a device, switched on or not, and makes a draft. A platform admin checks and sends it. Nothing leaves without a person, unless the admin switches that on (ADR-090). Screens that are added later count from the next month. There is no settlement for part of a month.
The price is copied to the customer, so changing a plan changes no agreement. The lines of an invoice can only change while it is a draft; the database refuses the rest. Months are unique per customer, unless the earlier invoice was cancelled or failed.
Contracts and invoices are records of the platform itself. Platform admins see them without support mode, and every change is in the audit log of the customer. Support agents have no access.
Invoices from test mode are marked, and are the only ones that can be deleted.

## ADR-050 — Storage per plan
Decision: a plan says how much media a customer may store. Without a subscription that is 20 GB. The size is reserved when an upload starts. A customer who goes over the limit after a change of plan keeps everything and cannot add more.

## ADR-051 — Suspending does not switch screens off
Decision: when a customer is suspended or closed, nobody of that customer can log in and players get nothing new. The screens keep playing what they have (ADR-036). Nothing is deleted. Contracts keep running until somebody ends them, because closing access and ending an agreement are two decisions.

## ADR-052 — Backups with pg_dump and rclone
Decision: `deploy/backup.sh` needs only Docker. It makes a full dump of the database and copies media that is new, encrypted before it is written (rclone, MIT, `crypt`). A file that was deleted moves aside until no backup needs it. `check` restores the dump into a temporary database and reads every file. `restore` loads into a new database and swaps the names at the end, so that a failure changes nothing and the old data stays. CI loses everything and restores it on every pull request. Up to a day of changes can be lost, because this is no continuous archive; for more customers, use a managed PostgreSQL with point-in-time recovery.

## ADR-053 — Metrics without customers in them
Decision: the API and the worker have `/metrics` for Prometheus (`prom-client`, Apache-2.0), which the reverse proxy does not pass on. Routes appear as patterns. No metric or request log holds an id of a customer, an address or a query. Prometheus, Alertmanager and node-exporter are in an optional Compose profile. Every request has an id, in the answer and in the log.
Tracing with OpenTelemetry is left out: there are two services and one database, and the request id finds the same. Warnings from the same machine say nothing when that machine is down, so the runbook asks for a check from outside.

## ADR-054 — Scans on every pull request
Decision: CI fails on a known vulnerability of level high or critical in production packages (`pnpm audit`) and in our images (grype), when a fix exists. The contents of the images are kept as an SBOM in CycloneDX. The scanners are pinned by digest. An accepted risk goes in `deploy/grype.yaml` with a reason and a date.

## ADR-055 — Apps are our own programs with settings
Decision: an app such as a clock, a ticker or the weather is a row that belongs to a customer: a type from a fixed list, and settings that are checked against a schema. A customer never brings code, HTML or an address that a player opens, so ADR-035 stays true. `packages/app-views` draws the apps, with plain DOM and without a framework, for the player and for the dashboard. A preview is therefore the same drawing as on a screen.
(Replaced by ADR-098: an app has no draft.) Playlists and layouts refer to it by id, so its place still follows ADR-029. An app in use cannot be deleted.
In a published playlist or layout, apps are a separate list (`apps`, `appZones`) with their place in the complete order. Players older than 0.9 do not read it and play the rest. The same holds for a type of app that a player does not know yet. The clock that a layout could hold before became an app of its own; versions that were already published keep the old one.
Apps are not in the playback log, because an event is about a file.

## ADR-056 — Data for apps travels apart from the manifest
Decision: the server fetches the weather and calendars, and the player gets the result, signed, from `GET /players/app-data`. In the manifest it would give every player a new version with every change of temperature. The answer only has the apps in the manifest of that player, and is empty when nothing changed. The player checks the signature, refuses data that is older or meant for another player, and keeps the last data on disk. So a screen without a connection goes on with the weather for about two days, and with an agenda for two weeks beyond what it shows. After that the app shows nothing, and a playlist skips it: no information is better than wrong information.
The place or address where data comes from never goes to a player. The address of a private calendar gives access to all of it, so only people who may change the app can read it in the dashboard, and it is in no log.

## ADR-057 — Fetching an address that a customer typed
Decision: the worker stands next to the database, so a calendar address must not make it reach something inside (SSRF). It only uses https on port 443, looks up the name itself, refuses every address that is not on the public internet, and connects to exactly the address that it checked. A redirect is checked again, at most three times. A calendar can be 5 MB and gets 15 seconds. Reading it runs with a time limit too, because a rule such as "every 31 February" never ends in the library.
A calendar in the local network of a customer therefore does not work.
Of an event, only the title, the time and the place are kept. Descriptions and guests are dropped, and events that are marked as private or confidential are left out. New dependency: `ical.js` 2.2.1 (MPL-2.0, no dependencies of its own, used by Thunderbird), because repetitions, exceptions and time zones of calendars are easy to get wrong. The licence asks to share changes to that library itself; we make none.

## ADR-058 — Weather from MET Norway
Decision: the weather comes from the Norwegian Meteorological Institute (`api.met.no`), which covers the whole world, needs no key and allows commercial use under CC BY 4.0 with its name on the screen (checked on 2026-12-29: api.met.no/doc/FAQ and /doc/License). Its terms ask for an address to reach whoever runs the server. That is `WEATHER_CONTACT`; without it, weather apps stay empty and say why. The worker asks once per place for all customers together, rounded to about a kilometre, and not before the answer expires. There is no guarantee that the service stays available. Another source only has to implement `WeatherProvider`. This choice is made by Claude and awaits confirmation by the product owner.
A place is looked up in the dashboard in a list of our own with 20,000 places in Belgium, the Netherlands, Luxembourg, France and Germany (GeoNames, CC BY 4.0, made with `scripts/build-places.mjs`), so nobody else sees what is typed.

## ADR-059 — One list of products for each customer, without a draft
Decision: categories, products and promotions form one catalog per customer. The app `menu` only names the categories that it shows and how it looks, so a price is written down once. (Replaced by ADR-098: saving applies at once, everywhere.) A product has up to four prices with a name, in cents and with VAT.
Allergens are the 14 of EU regulation 1169/2011. A product where nobody filled them in is not the same as one without allergens: the menu then tells guests to ask. A category that a menu shows cannot be deleted.
`GET /catalog` has no pages, against the rule for large collections, because it is limited: 50 categories, 500 products and 50 promotions. The screen needs all of it anyway.
Not included: a link to a till, stock, other currencies, photos of dishes, translations of names, and a check of the legal rules for announced price reductions. This choice and the next two are made by Claude and await confirmation by the product owner.

## ADR-060 — Products travel as data for apps, and the screen decides on promotions
Decision: products and promotions go to a player as signed app data (ADR-056) and not in the manifest. A changed price is no new version, and a rollback (ADR-037) never brings old prices back. A player that shows a menu asks with every heartbeat, about every 30 seconds.
The player gets the normal prices and the rules of a promotion, and works out the price every second in the time zone of the screen. So happy hour starts and stops on time without a connection. When several promotions run, the best price for the guest counts; discounts are not added up, and a price never goes up. A promotion that ends before it starts goes on until the next day.
Unlike the weather, a menu does not expire without a connection: an empty screen above the counter is worse than a price of yesterday, and the dashboard shows that the screen is offline.
Players of 0.9 refuse an answer with an unknown type of data as a whole. New types are therefore in a separate field `more`, which 0.9 ignores and which newer players read type by type.

## ADR-061 — Reading Excel in the browser, with our own code
Decision: the browser reads the file and sends only products to the API, which checks them like any other input. No file of a customer is opened on the server. An `.xlsx` is a zip with XML, and we need only the text and numbers of the first sheet, so about 200 lines with `DecompressionStream` and `DOMParser` do it. The known libraries are large, or no longer publish on npm. There is a limit on the unpacked size. The old `.xls` and files with a password are refused with an explanation.
Importing adds and changes, and never deletes. An empty cell changes nothing. A row with an unknown allergen or a price that is not clear is skipped and named, because guessing is dangerous there. The download is CSV, safe for formulas as in ADR-045, and can be imported again.

## ADR-062 — What an item of a playlist can be, and when it plays
Decision: an item is a file, an app, a place for an advertisement, another playlist, a layout or a tag. Each, except a place, can have days, hours and dates (`when`) and tags of screens. A file can have a `when` of its own, which counts wherever the file is used and at once, like the settings of an app. All limits must agree. They follow the clock of the screen, and hours that end before they start go on until the next day, as for promotions (ADR-060).
A playlist cannot contain itself, directly or through others. A layout can be in a playlist, but not in a playlist that is in a zone: a device could not show layouts within layouts. The API checks this against drafts and published versions together, under a lock per customer, so that two people cannot make a circle at the same time. A nested playlist or layout must be published first, and follows its own newest published version.
A nested playlist always plays completely. Playing a few of its items per turn is not included. When nothing in a playlist may play, the screen is dark; the editor warns when every item has a condition.
Advertisements ignore the `when` of a file, because the booking has the agreed hours. This choice and the next four are made by Claude and await confirmation by the product owner.

## ADR-063 — The server fills in tags, the screen looks at the clock
Decision: the manifest is made per player, so the server already leaves out what is for other screens or is over, and replaces a tag by the files that have it now, by name, at most 200. A new file with that tag comes along without publishing, because somebody chose the tag and not the files. This is an exception to ADR-029.
Hours and dates that can still come go to the player, and the page checks them every second. So they work without a connection. An image, app or layout stops when its hours are over; a video plays to its end.
Players of 0.10 must not play something at a wrong time. Everything they do not know is therefore in separate lists (`more`, `limitedZones`), as for apps in ADR-055: an older player skips it and plays the rest.

## ADR-064 — Shuffle and transitions
Decision: a shuffled playlist plays every item once per round, in a new order, and does not begin with what came last. Places for advertisements stay where they are, because an advertiser booked a place. A nested playlist keeps its own order and stays together.
A transition (fade or slide, 0.6 seconds) belongs to the outer playlist and also holds within nested ones. The time of an item starts after the transition, so the report never counts a play that was half visible. It uses the animations of the browser, without a dependency.

## ADR-065 — Taking over screens
Decision: a takeover is a schedule with its own level, between an emergency and what is planned. Everybody who may plan may use it, and it starts now, for a time or until somebody stops it. It cannot repeat. An emergency stays for real emergencies, with fewer people who may send it.
To a player it is a normal schedule with a priority that nobody can choose, so older players follow it too. It also comes through on a screen that was put back to an earlier version, because somebody asks for it on purpose.

## ADR-066 — Every month and every year
Decision: a schedule can repeat on a day of the month, on the first to fourth or the last of a weekday, or on a date of the year. In a month without a 31st, the last day counts; 29 February becomes the 28th. One occurrence can take 28 days in a month and 365 days in a year, so occurrences never overlap.
Players only know once and every week. The API writes these occurrences out for 14 months, so older players follow them as well. A screen that has no connection for longer than that misses them.

## ADR-067 — Texts and shapes are data, drawn by the player
Decision: a part of a layout is a file, a playlist, an app, a text or a shape. Texts and shapes have settings from a fixed list that are checked against a schema, so a customer still brings no HTML (ADR-035, ADR-055). `packages/app-views` draws them for the player and for the editor, so the preview is what a screen shows. The size of the letters is in pixels of the canvas and does not adapt itself: somebody who designs decides that.
A layout has a size of its own, from 320 to 7680 pixels, that cannot change later, because every part has a place in it. A screen shows it as large as possible, with black next to it when the shape differs.
Layouts for older players keep their form. Texts and shapes are in a separate list, as in ADR-062, so a player of 0.11 shows the rest. This choice and the next six are made by Claude and await confirmation by the product owner.

## ADR-068 — Templates and locks
Decision: our own templates are code in the dashboard, with places for texts and pictures and the colors of the house style. Choosing one makes a normal layout, so a later version of a template changes nothing on a screen. A template of a customer is a layout that cannot be published or planned, only copied.
A lock belongs to a part: `place` keeps its place and look but lets others change the text or picture, `all` keeps everything. The API compares what is saved with what was there, so a lock does not depend on the editor. Owners and administrators (`design:manage`) set locks and are not bound by them. Somebody else can still put a part of their own over a locked one.
Emergency messages are templates too. One click makes and publishes the layout, and the form to send it opens with it. Sending stays a separate step.

## ADR-069 — House style and fonts
Decision: a customer has up to eight colors, a logo and two fonts. A layout takes these over when it is made. Changing the house style later does not change what is on the screens, because a published version never changes (ADR-029).
Eight fonts come with the software (SIL Open Font License 1.1, from the `@fontsource` packages, which hold only files), so nothing is fetched from Google. An uploaded font is a file like any other: the worker checks it, and the player keeps it for offline use with a checksum. A damaged font can harm the program that reads it, so the worker checks its structure and it is served only to our own pages. The dashboard says to add only fonts with a licence for screens. Apps use their own letters and not these fonts.

## ADR-070 — Converting instead of refusing
Decision: this replaces the last part of ADR-023. A video that a player cannot play is converted to H.264 with AAC, at most 1080p and 60 fps, and pictures of other types become WebP. A file that is already good is left alone. The original is not kept, because nothing uses it and it costs space. Videos up to 8K and one hour are accepted. HEIC of iPhones is refused, because the codec has patents and our image library does not read it; browsers on an iPhone usually send a JPEG.
Converting has its own queue and does one file at a time, so that checking small files goes on. An SVG is drawn from memory, without access to other files, and is never sent to a browser as SVG.

## ADR-071 — Documents become images, and Office files are read elsewhere
Decision: every page of a PDF becomes a picture, at most 50, in a folder with the name of the document. That way they work in playlists and layouts like all other files, also offline. A document does not change with the original: upload it again for that.
Office files go through Gotenberg 8 (MIT) with LibreOffice (MPL-2.0) in a container of its own. Such files come from outside and LibreOffice is large, so the container has no secrets, no way to the internet or the database, no privileges and a limit of 1 GB. It stops LibreOffice when nobody needs it. PDF pages are drawn by `pdftoppm` of Poppler (GPL, a separate program) in the worker, with a time limit. The conversion looks slightly different from Microsoft Office when a font is missing.
Alternatives: LibreOffice in the worker would stand next to the database, and an online service would see the files of customers.

## ADR-072 — Folders besides labels
Decision: a file is in one folder at most, and can have many labels. Folders go five deep, with at most 500 for a customer. A folder says nothing about access. Only an empty folder can be deleted, so nobody loses files with one click.

## ADR-073 — Free photos from Pexels
Decision: photos come from Pexels, which allows free commercial use and has a free key (checked on 2026-12-29: pexels.com/license and pexels.com/api/documentation). The API asks, so the key stays on the server and Pexels does not see which customer searches. The thumbnails do come from Pexels, so it sees the address of the browser. A chosen photo is copied to our own storage and goes through the same checks as an upload. The name of the photographer stays with it.
Without `PEXELS_API_KEY`, the search says that it is off. All customers share 200 requests an hour, so each customer has a limit. Pexels can end this at any time; photos that were copied stay.

## ADR-074 — Web pages of a customer run apart from our own page
Decision: an app of type `webpage` shows a page of the internet in an `iframe` with a sandbox: scripts run, but the page cannot replace ours, open windows, ask questions, download, or use a camera or microphone. It gets no referrer and cannot be touched. Its origin is always `https`, and that of our page is `http://127.0.0.1:8750`, so `allow-same-origin` gives it only its own storage and never ours. The agent also refuses every request that comes from another site, and `deploy/player/chromium-policy.json` closes the local network, other ports, files and permissions in the browser of the player.
Only addresses with `https` and a public name are accepted: no numbers, no names of a local network, no login in the address. The check of names is on the address as typed; a public name that points to a private address must be stopped by the policy of the browser, which still has to be tried on a real device (docs/PLAYER.md).
This is an exception to ADR-035 and ADR-055 for content of the customer, and never for advertisements: an advertiser still gives only pictures and videos. This choice and the next four are made by Claude and await confirmation by the product owner.

## ADR-075 — Live pictures over HLS
Decision: a stream is an HLS address over `https`. Chromium on the Pi cannot be relied on to play HLS itself, so the page uses `hls.js` 1.7 (Apache-2.0, no dependencies, actively maintained). RTSP and streams in a local network are not included: a browser cannot read them. A stream plays only when its maker allows other pages to use it (CORS), because going around that through our server would cost traffic and may break the terms of the maker.
YouTube addresses are refused with an explanation. Its terms do not allow showing videos in public.
The worker looks at the address of a page, stream or radio when it is saved and every six hours, and the dashboard says when it cannot work. That is only a warning: the player tries anyway.

## ADR-076 — A camera or decoder in a USB port
Decision: the page opens a USB camera, or a stick that turns HDMI into USB, like any browser does. The picture stays on the device: nothing is recorded or sent, and a screenshot shows a label in its place, because there can be people in it (GDPR). Sources with copy protection stay black, and we do not go around that.

## ADR-077 — Music behind the content
Decision: radio and own music are apps that cannot be looked at. A playlist or layout has one of them as its background music. Only what fills the screen as a whole counts, so a nested playlist does not change the music. While there is music, every video, stream and camera is silent, also an advertisement. When the next content has the same music, it plays on without a gap. An emergency message has only its own music. The sound of a web page cannot be switched off from outside.
The license to play music in public (in Belgium: Unisono) is up to the customer, and the dashboard says so.

## ADR-078 — One kind of sound file
Decision: every uploaded sound becomes AAC of 192 kbit/s with the same loudness (-16 LUFS), without tags or cover. So one track is not suddenly louder than the next, and every player can play it. Sound goes to a player in the manifest like all files, with a checksum, and plays without a connection. Files longer than ten minutes wait in the queue for conversions, and the longest is four hours.

## ADR-079 — A touch opens content of our own
Decision: every part of a layout can have one action: open a playlist or layout, go one step back, or go to the start. So a kiosk is a set of layouts that refer to each other, made with the same editor as everything else, and it works without a connection because all of it is in the manifest. A player holds only what it can reach. Something that was not published yet does nothing when touched, so layouts that refer to each other can be made in any order.
A visit has no advertisements and no music of its own, and is not in the reports of advertisers' plays. It ends after a time without a touch that belongs to the layout (60 seconds unless changed). What is planned waits for a visitor, at most ten minutes. An emergency or takeover does not wait. A layout without a way back gets a button to close it.
Web pages still cannot be touched (ADR-074): a visitor could leave the page, type something or open something that nobody chose. Nothing about visitors is counted or kept. This choice and the next four are made by Claude and await confirmation by the product owner.

## ADR-080 — A catalogue and an album as apps
Decision: the app `catalog` shows the products that menus already use, with one photo each, by category. Prices, promotions and sold out follow within a minute, like on a menu (ADR-060). The app `album` shows chosen pictures to leaf through, such as the pages of an uploaded PDF. There is no basket, order or payment.
They draw with the same code in the dashboard, so the example there can be tried with a mouse.

## ADR-081 — Buttons and sensors are keys
Decision: a button is something that sends a key: a USB or bluetooth button that acts as a keyboard, or a pin of the Raspberry Pi that the system turns into a key with its own driver (`gpio-key`). So the player needs no extra software, dependency or rights for hardware. Twelve pins without another usual task get the keys F13 to F24, which no usual keyboard has. The installer sets the pins, because that needs root and a restart, and so cannot be done from the dashboard.
A sensor that keeps its pin high counts as a key that is held down, and keeps its content on the screen. A signal shows content, and never reports to the server that somebody was there (GDPR). Sensors that measure a value, such as a temperature, and buttons over the network are not included.

## ADR-082 — Screens in sync follow the clock, not a leader
Decision: a screen group can play in sync. Every player works out from the time and the lengths in the playlist what must be on the screen, counted from a fixed moment. No player leads, they do not talk to each other, and one that starts later is right at once. For this the player asks the server for the time (`GET /players/time`), six times in a row every two minutes, and uses the fastest answer. A video cannot start at an exact moment in a browser, so the page measures where it is and plays up to 5% faster or slower, or jumps when it is more than 0.7 seconds off.
In sync there is no shuffle and there are no booked advertisements, because each player chooses those by itself. Web pages, streams and cameras are not in step.
Alternatives: a leader in the local network needs open ports and a new choice when it fails. PTP needs special network equipment. Multicast video needs another player than a browser.
On one computer, two players changed within a few milliseconds of each other in the browser test. How close two real devices are has to be measured (docs/PLAYER.md).

## ADR-083 — A video wall is a window on a larger page
Decision: a wall is a group in sync, of up to 8 by 8 screens of the same size and direction. Each player draws the whole picture as large as the wall and shows its own part. The customer fills in the width of one picture and the distance between two, so a line goes on straight behind the edges. No special file is needed: every video and layout works. The price is that each player reads the whole video, and that a picture is enlarged: a wall of 2 by 2 with a 1080p video shows no more detail than one screen.
A wall ignores touch, buttons and sensors, because each screen would do something else.

## ADR-084 — Claude for the help with layouts and texts
Decision: the API asks Claude Opus 5.6 of Anthropic, through the official package `@anthropic-ai/sdk` (Apache-2.0, maintained by the company itself). Everything about this company is in `apps/api/src/ai/claude.ts`, behind an interface of one function, so another provider means another file. Without `ANTHROPIC_API_KEY`, the dashboard shows nothing of it.
The model costs $4 for a million tokens in and $20 out (checked on 2026-12-29). A layout takes about 4,000 tokens out, so roughly 5 to 15 cents; a short text is a cent or less. These are estimates and not measurements. An answer stops at 16,000 tokens, so a request never costs much more than 35 cents, and 200 of them at most about 70 dollars for a customer in a month. Each customer has 200 requests a month (`AI_MONTHLY_REQUESTS`), counted before the provider is asked, and ten a minute. A platform admin sees the use of every customer, without what they wrote.
Anthropic keeps requests for this model for 30 days. When the model declines a harmless question, another model of Anthropic answers it (the `fallbacks` option).
This choice and the next three are made by Claude and await confirmation by the product owner.

## ADR-085 — AI proposes and a person decides
Decision: nothing that the AI writes is saved or shown on a screen by itself. A layout is a proposal until somebody uses it, and then it is a draft like any other. A text is shown beside the old one. The answer of the model is data in a fixed shape, never HTML, and the server makes it right: everything on the canvas, letters that fit, colours that can be read, and only the apps and logo of this customer. When the numbers in a rewritten text differ from the original, the dashboard warns, because a wrong price is the worst mistake here.
What a customer types goes to the model as data and apart from the instructions. It gets the description or texts, the colours of the house style, and the names of apps. It never gets the name of the customer or of a user.

## ADR-086 — An assistant connects over MCP
Decision: `POST /api/v1/mcp` speaks the Model Context Protocol, with the official package `@modelcontextprotocol/server` 2.6 (Apache-2.0). It serves clients of the version of 2026-07-28 and older ones, without sessions. The tools call the same services as the dashboard, so the same checks and the audit log apply. An assistant can look at screens, content, planning and products, and with a key that allows it: take over screens for a time, plan, switch a plan on or off, change a price, mark something sold out, and send a command to one screen.
Emergency messages, members, advertisements, invoices and making or deleting content are left out: a misunderstanding there costs the most. A tool that changes something says so, and the assistant is told to ask first, but whether it does is up to the assistant.

## ADR-087 — Keys instead of OAuth
Decision: an owner or admin makes a key for each assistant, to look only or also to operate, for at most a year. This is the only part of sprint 16 that sprint 18 needs. The database holds a hash. A key never does more than the member who made it may do now: another role counts at once, and the key ends with the membership. It opens only the address for assistants and not the rest of the API. The audit log names the key next to the member. Support staff cannot make keys.
An assistant must be able to send a fixed header. Some only know OAuth 2.1; they cannot connect yet. An assistant on the internet needs a public https address of the server.

## ADR-088 — A fixed menu, and an overview as the first page
Decision: the product owner chose design A, "Helder", out of four on 2026-12-30: a fixed menu on the left with every section in groups, a bar with search, and a page that starts with the state of the screens. The address of a customer opens this overview, and the details of the organisation moved to `/gegevens`.
The frame belongs to the session and is drawn once. A page of a customer puts its menu and search in it through a portal, because only that part knows the customer and the role. There is one style sheet as before, and no library for components or icons.
The overview and the search use the existing endpoints, and combine them in the browser. That is enough for the number of screens and products that a customer can have now. The picture next to a screen comes from the content as it is in the editor, because the API has no picture of what was published. It is there to recognise something, not as proof of what was shown.

## ADR-089 — Mollie collects, with a mandate that the customer gives
Decision: a customer can have its invoices collected. An owner or admin of the customer agrees in the dashboard and makes a first payment of 2 cent through Mollie, with which the bank confirms the account. That gives a SEPA direct debit mandate, or permission for a card when the customer pays with one. Typing in an account number would be easier, but then we would have to prove the permission ourselves. Staff cannot do this for a customer, also not in support mode; they can end it.
With a mandate, the invoice goes to Mollie as `paid` with the ids of the customer and the mandate. Mollie then issues it, collects at once and says `pending-payment` until the money is there. The rules of SEPA ask for a notice of 14 days before collecting, unless both agree on less. The text that the customer accepts says that the invoice is the notice and that collection can start the same day. The version of that text is stored with who accepted it and when.
DSignOS keeps the ids and the last four characters of the account. The mandate is checked right before each invoice. When Mollie does not answer, nothing is sent. When collection fails or is taken back, the invoice becomes an ordinary unpaid one, and later invoices are not collected until it is paid: every failed attempt costs money and may annoy a customer who disagrees.
The cents of the first payment are not on an invoice. The accountant must say how to book them. The amount and the behaviour of Mollie come from its documentation and SDK, and were not tried with a real account.

## ADR-090 — Sending by itself is a choice, and off at first
Decision: a platform admin can let drafts go out by themselves from a chosen day of the month. It is off after an update, because a sent invoice cannot be taken back. A draft rests for a day first. Drafts of an earlier month, with an error, without billing details, or of a customer who is suspended or closed wait for a person. A change to a contract now counts the draft of this month again, so that it does not go out with the old agreement; the screens are counted again at that moment too.
Everything goes out on weekdays from 9 to 17 in Belgian time. Public holidays are not taken into account.

## ADR-091 — Reminders come from DSignOS, without costs
Decision: three reminders, by default 3, 10 and 20 days after the due date, off at first. DSignOS sends them and not Mollie, because the API of Mollie has no setting for it; leave the reminders in the dashboard of Mollie off, or customers get both. Right before a mail, DSignOS asks Mollie whether the invoice was paid. After a payment that was taken back, the days count from then. Somebody who is very late still gets them one by one. Staff can pause them per customer. Nothing is mailed about invoices from test mode, because the addresses are real.
All customers are enterprises. For late payment between enterprises, the law of 2 August 2002 gives a right to interest and to a fixed 40 euro. DSignOS charges neither: that needs a document of its own and a decision about the customer. The last reminder can mention it, which is off until somebody with knowledge of the law has read the text. A customer is never suspended by itself.

## ADR-092 — The start of a customer follows from what there is
Decision: a new owner or admin is led in four steps to a first working screen: a location, something to show, a screen, and the moment that it plays. No progress is stored. A location, content that every screen shows when nothing is planned, a paired player and a player that says what it shows are the steps themselves. So the start cannot disagree with the rest of the dashboard, it goes on after a break or on another computer, and it needs no migration. The end is what the player reports, and not that somebody pressed a button.
Content comes before the screen, so that a screen shows something of the customer as soon as it is paired. Only templates that need words and at most one photo are offered. What the customer makes is a normal layout, published and set as the default for all screens.
A customer is still made by a platform admin. Signing up without one needs terms, a check on abuse and a way to pay first.
This choice is made by Claude and awaits confirmation by the product owner.

## ADR-093 — Opening hours belong to the place, and the player follows them by itself
Decision: a location has opening hours, and a screen follows them, has its own, or is always on. Without hours nothing changes for anybody. The hours are weekdays with periods, one choice for all public holidays, and exceptions with dates. The ten legal holidays of Belgium are calculated (`packages/scheduling/src/hours.ts`), so no list has to be kept up to date. Another country needs another list.
They travel in the optional part `device` of the signed manifest. The player follows the newest manifest for this at once, also while its files are still on their way, because closing time must not wait for a video. Going back to an earlier version of the content does not bring back old hours.
While the television is off, the page is black and nothing plays, so no playback event or advertisement counts. The share of an advertisement is spread over the hours in which both the booking and the screen are on. An emergency always turns the television on. A takeover does not, because it can last for days.
"Tv on" and "Tv off" by hand last until the place opens or closes, or until another device gets its turn. So nobody has to remember to undo it.
This choice and the next four are made by Claude and await confirmation by the product owner.

## ADR-094 — The television over HDMI-CEC, from the program that starts the browser
Decision: `cec-ctl` (v4l-utils, GPL-2.0, a separate program of the operating system) turns the television on and off and asks its state. For monitors without CEC there are two other ways: no signal (`wlr-randr`, MIT), after which most monitors go to sleep, or only a black picture.
The kiosk program does this and not the agent: its user already belongs to the group that may use the HDMI cable, so the agent, which holds the credential, gets no new rights. It asks the agent every two seconds what the television must do (`GET /api/tv`).
It asks a television at most three times. After that, somebody with the remote control has the last word, until the next opening, closing or command.
Alternatives: `libcec` needs its own library and daemon. A network interface per brand would work for some televisions only, and needs its own code for each.

## ADR-095 — Moments for the volume and another HDMI input
Decision: a moment has days, hours, dates, screens, and one of two things: a volume, or an HDMI input. Of two at the same time the newest counts. During an input, the television stays on after closing time, because a match can take longer, and the player plays nothing. The volume that somebody sets by hand during a moment goes before it until it ends.
The switch announces the address of the other input as the active source. The standard means this for the device itself, so whether a television listens has to be tried.

## ADR-096 — Large files at night, and a daily restart
Decision: a location can have hours for downloading. Only a manifest with files that are not here yet waits. It does not wait when nothing else plays, for an emergency or takeover, to repair a damaged file, or after "Inhoud vernieuwen". A restart happens within a quarter of an hour after its time, and not when the device started less than an hour ago.

## ADR-097 — Wifi with a phone, over a network of the player
Decision: a player without a network offers one of its own, with a new password each time that only the screen shows. A phone joins it with a QR code, and chooses the wifi on one page. NetworkManager, which Raspberry Pi OS already uses, does the work through `nmcli`. A polkit rule gives the agent four of its rights and no more.
This happens a minute after the network is gone for a new player. A paired one waits three minutes and only does it in the first half hour after a start, so that a fault never puts codes in front of guests in the middle of the evening. Turning the power off and on brings the codes back. It offers its network for ten minutes, and then gives the known ones a minute.
The page has no encryption of its own, because no certificate fits such an address. The wifi password is protected by the encryption of the player's own network. Alternatives: Bluetooth needs an app; a file on the card needs a computer.

## ADR-098 — Saving and publishing are two steps for apps and products too
Decision: the product owner asked on 2026-12-30 that saving never changes a screen, and chose that this also counts for products, prices and promotions. Playlists and layouts already worked like this (ADR-029). What is sold out still applies at once, because nobody can wait with that. So do schedules, takeovers and emergencies, and the days and hours, tags and folders of media.
An app keeps its draft in `settings` and `source`, and what screens show in columns next to it. There is no history, unlike for a playlist, because these settings can hold a wifi password or the address of a private calendar. A draft with another place or address gets data of its own (`app_feeds.stage`), so the preview is right while screens go on with the old one. Publishing hands that data over, and no screen is empty in between.
Products are published all together, as one JSON document per customer in `published_catalogs`. A menu shows prices and promotions together, so publishing them one by one could show a combination that nobody meant. The cost is that one person also publishes what a colleague has saved. "Sold out" is written to both the draft and this document, and takes no other change along.
A playlist or layout can only be published when the apps in it are, and a menu only when its categories are. The API then answers 409 with a code, so the dashboard can say what to publish first.
The migration makes everything that is saved the first published version, so no screen changes with the update. An assistant (ADR-086) saves a price and publishes with a separate tool, `publish_products`.

## ADR-099 — What a customer can use depends on its plan, and screens never do
Decision: the product owner approved three plans on 2026-12-31: Start, Zaak and Keten. A plan now holds features and a number of AI requests per month, next to its price and storage. The features are promotions, import of products, conditions and tags for playback, takeovers, live content, advertising, assistants and interactive screens (`packages/contracts/src/features.ts`). Everything else is for everybody. What keeps a screen going, such as offline playback, outages, emergencies and opening hours, never depends on a plan.
A missing feature means that nothing of it can be added or changed; the API answers 403 with the code `FEATURE_NOT_IN_PLAN`. What exists can be seen, goes on playing and can be ended or deleted. So a smaller plan or a mistake in a contract never makes a screen go dark. The cost is that a customer keeps what it made before. A key of an assistant is the exception: it stops at once, because it is a way to make changes.
The API checks this where it saves, so an assistant or a script gets the same answer as the dashboard. The dashboard hides the forms and says why.
Staff can give one customer something extra, at once. Interactive screens are in no plan and are given this way; their price goes on the contract as a rental, because a plan has one price per screen.
A customer without a subscription can use everything, with the AI limit of the server (`AI_MONTHLY_REQUESTS`). That makes a trial possible, but it does not end by itself: also after the end of a subscription a customer has everything again until staff suspends it.
The migration gives plans that exist every feature and 200 AI requests, so no customer loses anything with the update. It adds the three plans, except where a plan already has that name.
Which feature belongs to which plan was approved with the prices. How the line is drawn inside a feature is a choice by Claude and awaits confirmation by the product owner: music of the customer itself, photo albums, playlists in playlists and transitions are for everybody.

## ADR-100 — A card in the corner says whether a change worked
Decision: the product owner found "Opgeslagen." too easy to miss, and chose a coloured card out of four examples on 2026-12-31. It is green when something worked and goes away after six seconds, but not while somebody has the mouse or keyboard on it. It is red when something did not work, and stays until it is closed, until the next notice or until another page opens. On a phone it is at the bottom.
One notice shows at a time. They are kept outside the pages (`lib/notices.ts`), so a card is still there after removing something brings the user back to a list. `ApiForm` and `ConfirmButton` ask for the text (`done`), so a new form cannot forget it. Null is for forms where the page itself changes, such as the login.
An error also stays next to the button, because the card can be closed and because screen readers announce that text. Where a form knows which part is wrong (`InputProblem`), it marks that part and the card leads to it.
The card covers the bar with the search field and not the buttons of the page. No dependency was added for this.

## ADR-103 — The public website is plain files, apart from the dashboard
Decision: the product owner chose the design "De straat" on 2026-12-31. `apps/site` builds it with Vite, which the renderer already uses, into HTML, CSS, drawings and fonts. It has no script, cookie, measurement or form, so its Content-Security-Policy allows nothing but its own files and it needs no cookie banner. A problem with the website cannot reach the dashboard, and it can also run at any web host.
A demo is asked by mail. A form would need a place to store personal data, protection against spam, and a mail provider that is not chosen yet.
What only the owner knows is in one file. While something required is missing, the page shows that, and asks search engines not to list it.
New dependencies: `@fontsource/caprasimo` 6.0.0 and `@fontsource/figtree` 6.0.0 (fonts under OFL-1.1, from the same project as the other fonts). Loading them from Google would send the address of every visitor there.
ADR-100 to ADR-102 are left free for work that runs beside this.

## ADR-104 — Visits to the website are counted, and visitors are not followed
Decision: the product owner asked for numbers on 2026-12-31 that only they can see. The website sends one small message for each page that is opened and each click on the mail address or phone number (`apps/site/src/visit.ts`). This replaces what ADR-103 says about no script and no measurement; there is still no cookie and nothing from other companies.
The API adds one to a number per day (`website_counts`) and stores nothing about a single visit. The web server of the website removes the address of the visitor before it passes a message on, and the browser sends only the name of the previous website. So there is nothing personal to keep, to leak or to ask permission for, and the privacy page can say exactly what is counted. The cost: only visits are known and not how many different people, because recognising somebody needs a cookie or a fingerprint.
Matomo, Umami and Plausible were not chosen: each is one more service with a login and a database to maintain, for more than was asked.
The numbers are in the dashboard, for platform admins only and after the second step of the login. Support staff and customers get 403.
Anybody can send a message, so numbers can be inflated. There is a limit of 600 messages a minute for everybody together, the pages are a fixed list, and at most 100 websites are kept as source per day. The numbers are an indication and nothing is decided or billed on them.
Days are those of Belgium, unlike other times, which are stored in UTC: a day of numbers cannot be moved to another time zone afterwards.

## ADR-105 — The numbers of the website go as far as they can without recognising anybody
Decision: the product owner asked for full numbers of the website on 2027-01-01. Added to ADR-104: time on a page, visits that end at once, which parts of the first page were looked at, clicks, campaigns (`utm_source`, `utm_campaign`), which source led to a click for a demo, hour, browser, system and language. All of it is still a number per day, and no message of a visitor can be connected to the next.
Left out: unique and returning visitors, the country, and the path of one visitor. These need a cookie, an identifier or the address of the visitor. Some tools make an identifier from the address and the browser that changes every day, and say that no consent is needed. The Belgian privacy authority itself asks for consent before it uses such a tool, so this does not do it. It is possible later, with a question for consent on the website; that choice is for the product owner.
Because nothing is connected, numbers cannot be combined afterwards, such as the time that visitors from Google stay. What must be combined is counted that way from the start, as with the source of a demo.
A visit ends when the page is closed or hidden for the first time. Not every browser tells that, so the parts that were looked at are a share of the visits that were measured.

## ADR-106 — Visitors of the website who agree to cookies are followed
Decision: the product owner chose cookies on 2027-01-01, for a picture as detailed as possible. This changes what ADR-104 and ADR-105 say about recognising nobody, and only for visitors who say yes. Everybody else is counted as before, so the totals do not depend on the answer.
What is kept of who agrees: a random number, and for each visit the start, source, campaign, country, device, browser, system, language and each step (`website_visitors`, `website_visits`, `website_steps`). These are personal data under the GDPR, although there is no name or address. They have no `tenant_id` because they belong to DSignOS.
The notice offers no and yes on the same layer with the same look, nothing is set before a yes, and "Cookies" at the bottom of each page opens it again. A no after a yes removes all visits of that number. When the server cannot be reached, following stops anyway and the next page tries the removal again. The answer counts for 180 days and visits are removed after 395 days by the worker. The number of yes and no is counted without knowing who said it.
The country comes from the time zone of the device and not from the address of the visitor. So the address still stops at the web server, there is no database of addresses to keep up to date, and no dependency. It gives no city, and the country of home for who travels.
The API sets the cookie with the answer as well as the page, because Safari removes a cookie that a page sets itself after seven days. The cookie is readable by the page on purpose and gives access to nothing.
Google Analytics was not chosen: it sends the visitors of the website to another company, needs an exception in the security policy, and the numbers would not be in the dashboard.
Anybody can send messages, so at most 5000 visits a day and 200 steps a visit are kept. What is above it is only counted.
This is about the website that sells DSignOS. Nothing is measured about people in front of a screen.

## ADR-107 — One Dockerfile, and only what changed is built again
Decision: the images of the API, worker, dashboard, website and migrations come from one `Dockerfile`, each with its own target. Before, four files each built the shared packages, and a change of one line installed all dependencies again. The image for the migrations was 3 GB, because it held everything that the build had left behind; it is now 1 GB.
The dependencies are installed from the `package.json` files and the lock file alone, in layers of their own. Turborepo and Next.js keep their results in a cache of BuildKit on the machine that builds. `docker builder prune -a` removes that cache: the next build is then slow and not wrong.
Measured on 4 cores, without the packages of Alpine: from nothing 160 and then 97 seconds, after a change in the contracts, API and dashboard 84 and then 26 seconds.
Next.js checks no types while an image is built, because CI does that on every change. It saves about 10 seconds. `pnpm build` and `pnpm typecheck` still check them.
