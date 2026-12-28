# DSignOS Raspberry Pi Player

## Software composition
- Raspberry Pi OS Lite 64-bit.
- `dsignos-agent`: Node.js/TypeScript daemon supervised by systemd.
- `dsignos-renderer`: local web application served on loopback.
- Chromium in kiosk mode renders the local player UI.
- SQLite stores device state, manifest versions, cache index and offline event queue.
- Media cache on local SSD/microSD.
- Watchdog checks renderer health and restarts failed process.

## Local directories
- `/opt/dsignos/agent`
- `/opt/dsignos/renderer`
- `/var/lib/dsignos/cache`
- `/var/lib/dsignos/state/player.db`
- `/var/log/dsignos`

## systemd services
Create separate `dsignos-agent.service` and `dsignos-renderer.service`.
Use `Restart=always`, restricted service user, `NoNewPrivileges=true`, `ProtectSystem=strict`, `ProtectHome=true`, writable paths only where required. Do not run player as root.

## Cache algorithm
1. Manifest received and signature verified.
2. Compare asset hashes with local SQLite cache.
3. Download missing assets to `.part` files.
4. Validate byte size and SHA-256.
5. Rename atomically into content-addressed path (`cache/sha256/<hash>`).
6. Confirm every required asset is present.
7. Persist manifest version and switch active pointer atomically.
8. Retain previous working manifest until new manifest is fully activated.
9. Evict unused assets only after successful activation and retention window.

## Playback events
Store events locally with UUID event_id, player_id, manifest_version, content_id, campaign_id nullable, started_at, ended_at, outcome, error_code. Retry upload with exponential backoff. API deduplicates on event_id.

## Device management
Pair with one-time short-lived code. Exchange for device credential. Rotate credentials periodically. Never put shared fleet-wide secrets in the image. Commands must be signed/authorized and acknowledged.

## Hardware test matrix
- Pi 5 4GB and 8GB.
- 1080p H.264 30/60fps.
- 4K HEVC 30/60fps (only if needed).
- Long-running 72-hour soak test.
- Network loss/recovery.
- Power interruption during asset download.
- Corrupt media and full disk.
- Renderer crash and agent restart.
- DST changes and Europe/Brussels scheduling.
- HDMI disconnect/reconnect and CEC support where applicable.

## Acceptance targets
- Boot to playback without user interaction.
- Cached playlist continues through internet outage.
- No partial manifest activation.
- Playback event queue survives reboot.
- Agent auto-recovers from renderer crash.
- 72-hour soak test without memory leak or playback stall.
