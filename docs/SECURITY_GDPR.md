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
- Remote support through VPN/zero-trust access; no public SSH on players.

## GDPR principles
- Define controller/processor roles contractually.
- Document purposes, lawful basis, retention and subprocessors.
- Minimize personal data in users, logs and support tickets.
- Provide data export, correction and deletion workflows where applicable.
- Establish retention schedule for account data, telemetry, invoices and proof-of-play.
- Use EU-region hosting and review data-processing agreements.
- Do not use cameras, facial recognition or individual visitor tracking in MVP.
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
| Advertisers (name, VAT number, optional email address) | Until the customer deletes them |

An advertiser is a company, but its email address can belong to a person. It is optional and DSignOS sends nothing to it. Playback events hold no personal data.

A screenshot shows the content of the customer and no camera image. Mails about outages go only to members that the customer chose, each separately.
