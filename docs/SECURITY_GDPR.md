# Security, privacy & GDPR

## Security controls
- TLS for dashboard, API, player and object storage.
- Argon2id for passwords; MFA for platform admins.
- HttpOnly, Secure, SameSite cookies; CSRF protection.
- Rate limiting and abuse detection on login, pairing, upload and commands.
- Tenant membership authorization on every tenant-owned operation.
- Device credentials stored hashed server-side; rotate and revoke.
- Signed manifests and short-lived signed media URLs.
- Signed player software releases; staged rollout and rollback.
- Audit log for admin/support/billing/device actions.
- Encrypted backups; tested restore procedures.
- No publicly exposed database, Redis, object storage console or MQTT broker.
- Addresses that a customer types are only fetched from the public internet (ADR-057).
- Web pages of a customer run in a sandbox on the player, without access to the player, its network, a camera or a microphone, and never for advertisements (ADR-074).
- Office files are read in a container without secrets, internet or access to other services (ADR-071).
- A player without a network offers its own for a short time, with a random password that only its screen shows. The page on it can only choose a wifi network (ADR-097).
- Remote support through VPN/zero-trust access; no public SSH on players.

## GDPR principles
- Define controller/processor roles contractually.
- Document purposes, lawful basis, retention and subprocessors.
- Minimize personal data in users, logs and support tickets.
- Of a linked calendar, keep only title, time and place, and skip private events (ADR-057).
- Provide data export, correction and deletion workflows where applicable.
- Establish retention schedule for account data, telemetry, invoices and proof-of-play.
- Use EU-region hosting and review data-processing agreements.
- A customer can show a USB camera on a screen. The picture stays on the device: it is not recorded, sent or put in a screenshot (ADR-076). The customer informs the people in the picture.
- Touches, buttons and sensors only change what is on the screen. Nothing about them is stored or sent, so they cannot be used to count or follow visitors (ADR-079, ADR-081).
- Do not use cameras to measure or recognise people, facial recognition or individual visitor tracking in MVP.
- Ad reporting should be aggregate operational proof-of-play, not personal audience profiling.

## Operational checklist
- DPIA screening if later introducing audience measurement or sensors.
- DPA with customers and subprocessors.
- Cookie/privacy notices for dashboard.
- Incident response and breach notification process.
- Access reviews and offboarding.
- Restore drills at least quarterly.

## Retention
| Data | Kept for |
| --- | --- |
| Measurements of players (temperature, signal, storage) | 30 days |
| Outages | 90 days after their end |
| Screenshot | Only the last one per player, until the next one, another device or deletion |
| Manifests | The last 20 per player |
| Playback events of the customer's own content | 90 days |
| Playback events of advertisements | 2 years, as proof for the advertiser |
| Invoices, with the name and address of the customer at that moment | Not removed automatically. Belgian law asks for years of retention: agree the period with the accountant |
| Request logs (route, status, time, request id; no address or user) | As long as Docker keeps them. Set a limit, see PILOT.md |
| Requests to the AI (customer, kind, model, tokens and time; no text) | Until the customer is deleted |
| Keys for assistants (a hash, name, maker and last use) | Until they are revoked or the member leaves |
| Prometheus | 30 days |
| Backups | `BACKUP_KEEP_DAYS`, 30 days. Deleted data is in them until then |
| Advertisers (name, VAT number, optional email address) | Until the customer deletes them |

A web page, stream or radio on a screen comes straight from its maker, who sees the IP address of the location.

Mollie receives the billing details of a customer and is a subprocessor for that. Name it in the DPA.
For automatic collection, Mollie also has the bank account or card. DSignOS keeps the last four characters, who agreed, when, and to which version of the text.

With `ANTHROPIC_API_KEY`, Anthropic in the United States receives what a user asks the AI: the description or texts, the colours of the house style and the names of apps, without the name of the customer or user. It keeps requests for 30 days and is then a subprocessor. Name it in the DPA and the privacy notice, and check the terms for transfers outside the EU before customers use it. The dashboard says that texts go to Anthropic and asks not to enter personal data.

An assistant that a customer connects reads names of screens, content, products and the planning. The customer chooses that assistant and its provider.

With `PEXELS_API_KEY`, the dashboard shows thumbnails from Pexels, which then sees the IP address of the person who searches. The search itself goes through our server, without the name of the customer. Mention it in the privacy notice.

An advertiser is a company, but its email address can belong to a person. It is optional and DSignOS sends nothing to it. Playback events hold no personal data.

A screenshot shows the content of the customer and no camera image. Mails about outages go only to members that the customer chose, each separately.
