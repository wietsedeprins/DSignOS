# Load test

Run it with `pnpm infra:up && pnpm build && node scripts/load-test.mjs`. It takes under a minute, uses its own database and removes it afterwards.

## Result of 29 December 2026

1,000 players of 20 customers, each with a playlist of 10 images. 50 requests at a time, 8 seconds per part. One API process, PostgreSQL, Redis and the test itself on one machine with 4 cores and 16 GB.

| Part                                      | Requests per second | Half within | 95% within | 99% within | Failures |
| ----------------------------------------- | ------------------- | ----------- | ---------- | ---------- | -------- |
| First manifest of 1,000 players at once   | 133                 | 358 ms      | 511 ms     | 654 ms     | 0        |
| Manifest, nothing new                     | 326                 | 148 ms      | 199 ms     | 210 ms     | 0        |
| Heartbeat                                 | 589                 | 83 ms       | 112 ms     | 139 ms     | 0        |
| Playback events, 100 at a time            | 72 (7,200 events)   | 684 ms      | 769 ms     | 854 ms     | 0        |
| List of players in the dashboard          | 278                 | 176 ms      | 219 ms     | 236 ms     | 0        |

The times are those of a server that is asked for as much as it can do. With less to do, answers are faster.

## What this means

A player sends a heartbeat every 30 seconds, so 1,000 players need about 33 per second. One API process handled 589. After a new publication, 1,000 players have their new plan in about 8 seconds, apart from the download of the files.

## What this does not say

- Media downloads were not measured. They go from storage to the player and depend on the network of the server.
- This was not the pilot server. Repeat the test there before the first 100 screens.
- Eight seconds show the speed, and not what happens after days. The 72-hour soak test of the roadmap is still open.
- All playlists were small. A plan with hundreds of files makes the manifest slower.
