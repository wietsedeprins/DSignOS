# Sprint 06 — Publishing, monitoring & remote operations

## Doel
Betrouwbare uitrol en beheer van schermen op afstand.

## Taken
- Manifest builder per player op basis van assignment + active schedule.
- Content package versioning, signing en rollback.
- Dashboard screen overview with status, last heartbeat, current content and errors.
- Player detail telemetry graphs and last screenshot.
- Commands refresh/reboot/screenshot/set volume with acknowledgement.
- Offline/online notifications and configurable thresholds.
- Bulk actions for screen groups.
- Audit all remote commands.
- Integration tests for publish -> download -> activate -> playback event.

## Acceptatie
- Nieuwe content wordt pas actief na volledige download.
- Rollback naar vorige manifest werkt.
- Offline alerts hebben geen flapping/spam.
