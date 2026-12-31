# Roadmap & release gates

## MVP pilot
- 1 tenant, multiple locations and 1–10 Raspberry Pi players.
- Media library, playlists, simple layouts, scheduling.
- Pairing, heartbeat, offline playback and remote refresh.
- Proof-of-play for internal content and ads.
- Basic third-party campaign workflow.
- Dashboard and audit log.

## V1 commercial
- Self-service tenant onboarding. *A guided start from the invitation to the first working screen since 0.18. Customers cannot sign up by themselves yet.*
- Plans/subscriptions, invoice integration.
- Advertiser portal and campaign reporting.
- Bulk deployment, player updates, support mode.
- 50–250 players pilot target.

## V2 scale
- Advanced templates and widgets. *Widgets since sprint 9, templates since sprint 13, web pages, live pictures and music since sprint 15, touch, buttons and video walls since sprint 17.*
- Opening hours and control of the television. *Since sprint 12, not yet tried on real devices.*
- Integrations (RSS, menu/POS, event data). *Weather and calendars since sprint 9, menus without a link to a till since sprint 10, help of AI and a connection for AI assistants since sprint 18.*
- Multiple player hardware profiles.
- Automated campaign pacing and partner/reseller model.
- Multi-region object delivery/CDN.
- Advanced availability and SLA monitoring.

## Go-live gates
1. 72-hour player soak test.
2. 7-day pilot at a real venue.
3. Restore from backup tested. *Automated in CI since sprint 8; still to do on the real server.*
4. Offline playback and reconnect tested.
5. Tenant isolation security suite passed. *Automated since sprint 8 (`authorization.int-spec.ts`).*
6. Ad proof-of-play reconciles against test schedule.
7. Privacy, contracts, DPA, terms and VAT workflow reviewed.
