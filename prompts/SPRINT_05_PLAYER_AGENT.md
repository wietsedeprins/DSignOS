# Sprint 05 — Raspberry Pi player agent & renderer

## Doel
Bouw een eigen offline-first player voor Raspberry Pi 5.

## Taken
- Maak `apps/player-agent` als TypeScript/Node daemon en `apps/player-renderer` als lokale web UI.
- SQLite state store en content cache.
- Pairing flow en device credential storage met beperkte file permissions.
- Polling/long-polling voor manifest en commands.
- Signed manifest verification (Ed25519); canonical serialization.
- Download queue met retry/backoff, `.part` files, SHA-256 and atomic rename.
- Renderer toont image/video playlist in Chromium kiosk.
- systemd unit files, watchdog, boot autostart en logs.
- Offline event queue met UUID en idempotent upload.
- Pi setup script voor Raspberry Pi OS Lite 64-bit.
- Geen Docker op de player in MVP; systemd services op host.
- Hardware benchmark instructions.

## Acceptatie
- Pair -> sync -> play end-to-end.
- Internet loss laat cached content spelen.
- Onvolledige download activeert nooit een nieuwe manifest.
- Reboot behoudt state en offline event queue.
- Documenteer 1080p H.264 test en 72-hour soak test.
