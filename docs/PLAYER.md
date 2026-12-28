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

### Protocol (sprint 2)
The schemas are in `packages/contracts/src/players.ts`. `scripts/test-player.mjs` is a small working example.

1. **Pair**: `POST /api/v1/players/pair` with the code. Store the credential on disk, readable only by the service user, before using it. Send it as `Authorization: Bearer <credential>`.
2. **Heartbeat**: `POST /api/v1/players/heartbeat` at the interval from the previous answer (30 seconds). `sentAt` must be newer than that of the previous heartbeat, also after a restart. On 409, take the time from the `Date` header of the answer and send a new heartbeat; a Pi has no battery-backed clock by default.
3. **Commands** come with the answer to a heartbeat and are repeated until acknowledged at `POST /api/v1/players/commands/:id/ack`. Remember handled ids on disk and acknowledge a reboot before rebooting, or the device keeps restarting.
4. **Rotate**: when the answer says `rotateCredential`, call `POST /api/v1/players/credential`, store the new credential, then use it. The old one works until the new one is used, so a lost answer does no harm.
5. **401** means that access was revoked or the tenant is suspended. Keep playing cached content and keep the credential, because a suspension can end; offer pairing again.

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
