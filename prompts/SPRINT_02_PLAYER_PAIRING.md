# Sprint 02 — Player registry & pairing

## Doel
Een Raspberry Pi-player veilig koppelen aan tenant, locatie en scherm.

## Taken
- Player, ScreenGroup en PairingCode modellen.
- Admin kan player aanmaken en eenmalige pairing code genereren.
- Pairing code cryptografisch random, alleen hash opslaan, korte TTL, single-use.
- Player exchange: code -> device credential; credential hash server-side opslaan.
- Heartbeat endpoint met player status, version, uptime, disk, temperature en network metadata.
- Player list/detail, online/offline status en last_seen.
- Commands queue: refresh, reboot, screenshot; command authorization en acknowledgement.
- Rate limits, replay protection en audit logging.
- Tests voor expired/reused code, revoked device en cross-tenant access.

## Acceptatie
- Pairing werkt end-to-end met testclient.
- Device credential kan worden ingetrokken en geroteerd.
- Geen fleet-wide shared secret.
