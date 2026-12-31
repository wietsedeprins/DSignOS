# DSignOS Raspberry Pi Player

Installing one is described in Dutch in `PLAYER_INSTALLATIE.md`. The reasons behind the choices are ADR-031 to ADR-039.

## Software composition
- Raspberry Pi OS Lite 64-bit. No Docker on the player.
- `dsignos-agent`: Node.js daemon supervised by systemd. It talks to the cloud, keeps the cache and decides what plays.
- `dsignos-renderer`: Chromium in kiosk mode inside `cage`, a compositor for one window. It shows the page that the agent serves on `127.0.0.1:8750`.
- SQLite (built into Node.js) holds the credential, the manifests, handled commands and the queue of playback events.

`pnpm player:dev [address]` runs the same agent and page on an ordinary computer. `pnpm player:package` makes the package for a Pi; so does `docker build -f apps/player-agent/Dockerfile --output release .` without Node.js.

## Files on the device
- `/opt/dsignos`: `node`, `agent` and `renderer`, owned by root.
- `/etc/dsignos/player.env`: address of the server and rotation. `/etc/dsignos/ca.crt`: optional own authority.
- `/var/lib/dsignos/state/player.db` and `/var/lib/dsignos/cache/sha256/<hash>`: only readable by `dsignos-agent`.
- Logs are in the journal and not in `/var/log/dsignos`: persistent, at most 100 MB. `journalctl -t dsignos-agent -t dsignos-renderer`.

## systemd services
Two services with two users, so that the browser cannot read the credential. Neither is root. The agent has no writable path but its state directory. Two polkit rules let it restart the device and choose a wifi network, and nothing more.

What recovers from what:

| Fault | Reaction |
| --- | --- |
| Agent crashes | Restarts after 3 seconds. The page keeps playing and reconnects. |
| Agent hangs | It pulses to systemd; after 90 seconds of silence it is restarted. |
| Browser crashes | The launcher ends and systemd starts both again. |
| Page hangs | The page pulses to the agent; after 60 seconds of silence the launcher ends the browser. |
| System hangs | The hardware watchdog restarts the device after 15 seconds. |
| Database damaged | Put aside, and the device asks for a new pairing code. |

## Cache algorithm
1. Receive the manifest. Verify its signature, its player and that its version is newer.
2. Compare the hashes with the files in the cache.
3. Download what is missing to `.part` files, two at a time. A broken download continues where it stopped.
4. Validate size and SHA-256, and rename into `cache/sha256/<hash>`.
5. Only when every file is present, store the manifest as the active one in one transaction.
6. Keep the previous manifest. Remove files that nothing used for 8 days, and sooner when the disk is full. 200 MB always stays free.

A download that fails is tried again after 5 seconds, and then ever longer up to 30 minutes. Meanwhile the current content plays on. A newer manifest replaces one that is still downloading.

## Device management
The device shows a one-time short-lived code, and its credential works once that is entered in the dashboard. Rotate credentials periodically. Never put shared fleet-wide secrets in the image. Commands must be authorized and acknowledged.

### Protocol
The schemas are in `packages/contracts/src/players.ts`. The agent implements it in `apps/player-agent/src/cloud.ts`.

1. **Pair**: `POST /api/v1/players/pairing-codes` gives a code and a credential. Show the code, and store the credential on disk, readable only by the service user. Send it as `Authorization: Bearer <credential>` with a heartbeat every few seconds: 401 until somebody enters the code in the dashboard, anything else means paired. After `expiresInSeconds`, try once more and then ask for a new code.
2. **Heartbeat**: `POST /api/v1/players/heartbeat` at the interval from the previous answer (30 seconds). `sentAt` must be newer than that of the previous heartbeat, also after a restart. On 409, take the time from the `Date` header of the answer and send a new heartbeat; a Pi has no battery-backed clock by default. Also send `manifestVersion`, `playing`, `volume` and `problem`: the dashboard uses them to show whether new content is active. Leave the first two empty in the first heartbeats after pairing, because the device may now belong to somebody else.
3. **Commands** come with the answer to a heartbeat and are repeated until acknowledged at `POST /api/v1/players/commands/:id/ack`. Remember handled ids on disk and acknowledge a reboot before rebooting, or the device keeps restarting.
   - `screenshot`: first `PUT /api/v1/players/commands/:id/screenshot` with a JPEG (`image/jpeg`, at most 2 MB), and then acknowledge. When only the connection fails, leave the command open: it comes again.
   - `set_volume` has a `volume` from 0 to 100. Keep it on disk.
   - `tv_on` and `tv_off` last until the place opens or closes, `tv_auto` ends them (ADR-093).
4. **Rotate**: when the answer says `rotateCredential`, call `POST /api/v1/players/credential`, store the new credential, then use it. The old one works until the new one is used, so a lost answer does no harm.
5. **401** means that access was revoked or the tenant is suspended. Keep playing cached content and keep the credential, because a suspension can end; show a new pairing code, but replace the stored credential only once the new one works.
6. **Manifest**: pairing also gives `manifestKey`, the public Ed25519 key that the device trusts from then on. `GET /api/v1/players/manifest?have=<version>` after every heartbeat gives `manifest: null` when nothing changed. Otherwise `payload` is the exact text that `signature` covers, after the prefix `dsignos manifest v1` and a line feed. `downloads` has a signed address per SHA-256 that works for about a quarter of an hour; ask again when one has expired. The schemas and `openManifest` are in `@dsignos/player-protocol`.
7. **Playback events**: `POST /api/v1/players/events/playback` with at most 100 events and a UUID as `Idempotency-Key`. Remove events from the queue only after the answer. An event that arrives twice counts once, because of its own id.
8. **Data for apps**: `GET /api/v1/players/app-data?have=<digest>` gives `feeds: null` when nothing changed. Otherwise `payload` is the text that `signature` covers, after the prefix `dsignos app data v1` and a line feed. Ask every five minutes, and with every heartbeat while an app has no data yet or when the manifest has a menu. Data of types that came after 0.9 is in `more`, apart from `apps`: a 0.9 player refuses an answer with an unknown type in `apps`, and so would lose its weather too (ADR-060). Do not ask when the manifest has no app that needs data. Refuse data for another player and data with an older `issuedAt`.

## Playlists
The manifest holds every playlist and layout that this player may need, also the nested ones, by id. The server already left out what is for other screens and filled in tags (ADR-063). The page does the rest, in `apps/player-renderer/src/sequence.ts` and `stage.ts`:

- It goes round a playlist and what is in it, one item at a time, and gets the next one ready while the current one plays.
- Hours and dates are checked when an item gets its turn and every second while it is shown, by the corrected clock of the device in the time zone of the screen.
- A layout in a playlist gets ready with all its zones, and starts to play when it becomes visible. It is never inside another layout.
- When nothing may play, the screen is dark, and the page looks again every five seconds.
- A transition takes 0.6 seconds, and the time of the item starts after it.

## Apps
The page draws the apps itself, with `packages/app-views`. Their settings are in the manifest and their data comes apart (ADR-055, ADR-056). Both are on disk, so apps work without a connection.

- An app that has nothing to show is skipped in a playlist, and leaves its zone empty: weather or an agenda that is too old, or a countdown that is over.
- The letters become as large as the zone allows. That is measured again only when the text changes its shape, not every second.
- A menu gets all its products with their normal prices, and the promotions. The page works out which promotion runs now, so a happy hour also starts without a connection. The products do not expire.
- A clock follows the time of the server, in the time zone of the screen or in its own.

## Web pages, live pictures and music
The code is in `live.ts`, `hls.ts` and `music.ts` of `apps/player-renderer`, the reasons are in ADR-074 to ADR-078.

- A web page runs in a sandbox. Before it is shown, the page asks for its address, because a browser does not tell when a frame shows an error. Without an answer, a playlist goes on with the next item.
- A page that stays on the screen loads again after the chosen time, behind the old one. When that fails, the old one stays.
- A stream or camera that stops for longer than a video may stand still is started again when it gets its next turn.
- Music plays apart from what is on the screen, and goes on when the next content has the same. A radio that stops is tried again after 5 seconds, and then less and less often, up to every minute.
- `music` in the manifest has the files of each app with own music. They are downloaded and checked like all files.
- `install.sh` puts `chromium-policy.json` in `/etc/chromium/policies/managed`. It closes the local network, files, downloads and permissions, and allows a camera only for our own page.

## Designs
A layout can hold texts and shapes, which the page draws itself with `packages/app-views` (ADR-067). They are not files, so they are not in the playback log.

- Eight fonts are part of the page. An uploaded font is downloaded with the other files, checked, and kept for offline use.
- A text waits for its font, but not forever: without it, the text is shown in a usual letter.
- A canvas with another shape than the screen is shown as large as possible, with black next to it.

## Touch, buttons and sensors
The code is in `stage.ts` and `visit.ts` of `apps/player-renderer`, and `browse.ts` of `packages/app-views`. The reasons are in ADR-079 to ADR-081.

- The page asks the agent for what a touch or button opens (`POST /api/open`). The agent makes it from the current manifest, without advertisements.
- A visit is a pile of at most 20 pages. Going back takes the last one off. A playlist plays once and then goes back.
- What is planned waits until the visit ends, at most ten minutes. An emergency or takeover ends it at once, and blocks touch and buttons.
- Somebody at the screen goes before a button or sensor. A second button replaces the first.
- `triggers` in the manifest holds the key of each button. Every key is kept from the browser itself. When two have the same key, the server sends only the oldest.
- A key that is held down keeps its content on the screen, and does not open it again.

## Screens in sync
The code is in `timeline.ts`, `stage.ts` and `media.ts` of the page, and `clock.ts` of the agent. The reasons are in ADR-082 and ADR-083.

- `sync` in the manifest says that this player belongs to such a group, and where it hangs in a wall.
- What has its turn follows from the time and the lengths of everything that is available then. Everything starts at a multiple of the round since 1970. Zones of a layout in a playlist start with that layout.
- The next item gets ready four seconds before its time, and appears exactly on time. When one player cannot show an item, it keeps the previous one until the next turn, so that the others do not wait.
- A video that plays alone in a zone has no length in the manifest. The page then takes the length of the file.
- The agent looks at the schedule at every whole second, so that a new schedule also starts together.
- Two players show the same only when they have the same version of the content. After publishing, they can differ until both have downloaded it.

## Opening hours and the television
The rules are in `rules.ts` of the agent, what happens on the cable is in `tv.ts`, and the kiosk program carries it out. The reasons are in ADR-093 to ADR-096.

- `device` in the manifest has the hours, how the television goes off, the moments, the hours for downloading and the time of the restart. It counts as soon as the manifest arrives, and is kept on disk.
- What goes before what: an emergency, then somebody who pressed a button, then a moment with another input, then the hours.
- The kiosk asks `GET /api/tv` every two seconds and reports what the television says with `POST /api/tv`. It looks after ten seconds whether it listened, asks three times at most, and then looks every minute.
- `cec-ctl` uses every `/dev/cec*` with something at the other end. A Raspberry Pi 5 has two.
- Try it by hand: `sudo cec-ctl -d /dev/cec0 --playback --to 0 --give-device-power-status`.

## Wifi with a phone
The code is in `wifi.ts` of the agent, the reasons in ADR-097. Only the systemd unit switches it on (`DSIGNOS_WIFI_SETUP=1`). The page is on port 8751 of the player's own network, and nowhere else. The chosen network becomes the connection `dsignos-wifi`; one from the installation of the card stays.

While the program `nmcli` runs, the chosen password is in its arguments, which other users of the device can see. There are none but the services of the player.

## Playback events
One event per item that was on the screen: event id, manifest version, playlist or layout, media, start, end, outcome (`completed`, `interrupted` or `failed`) and an error code. The queue keeps the newest 300,000 events, which is over a month of ten-second images. The event says what the browser played. It does not say whether the television was on, but nothing plays while the player wants it off.

An advertisement adds `ad`: the booking, the campaign and the creative.

## Advertisements
The manifest has the bookings for this player, and a playlist has places for them. While one item plays, the page asks the agent (`POST /api/ad`) what comes in the next place. The agent answers with one play of one booking, or with nothing, and then the page skips the place. The code is in `apps/player-agent/src/ads.ts`, the reasons are in ADR-044.

- A booking plays only within its days and hours, and only when it can also end within them.
- Per day, the limit counts by the calendar of the booking. In total, the player has a share that it spreads evenly over the booked hours.
- Only a completed play counts. The counters are on disk, so they survive a power cut. A replaced device starts with what the server knows.
- Just before it appears, the page checks that the offer still belongs to the current manifest and that there is time enough.

## Hardware tests
**None of these has been done yet: there was no Raspberry Pi during sprints 5 and 6.** Software tests cover the protocol, downloads, damaged files, restarts and loss of the connection. The installer and the services ran on Ubuntu with systemd, on x64 and with a virtual screen. Raspberry Pi OS, the real display, sound and hardware decoding are untested.

Record for each test: model, memory, storage, OS version (`/etc/os-release`), Chromium version, screen and result.

### 1080p H.264
1. Make two files, 30 and 60 frames per second, and publish each as the only item of a playlist:
   ```bash
   ffmpeg -f lavfi -i testsrc2=size=1920x1080:rate=60 -f lavfi -i sine -t 120 \
     -c:v libx264 -profile:v high -pix_fmt yuv420p -b:v 12M -c:a aac test-60.mp4
   ```
   Test real footage as well, because a test pattern is easy to decode.
2. Let it play for 15 minutes, and measure every 10 seconds:
   ```bash
   while sleep 10; do
     echo "$(date +%T) $(vcgencmd measure_temp) $(vcgencmd get_throttled) $(uptime)"
   done | tee benchmark.txt
   ```
3. Watch the moving parts for stutter, the loop for a black frame, and sound for drift.

The `Health:` line of the agent (every 10 minutes) also gives `video_frames` and `dropped`.

Pass: no visible stutter, less than 1% dropped frames, `throttled=0x0`, below 80 °C, and load below 3 on the four cores. The Pi 5 has no hardware decoder for H.264, so the processor does the work. When 60 frames per second fails, advise 30.

### 72 hours
1. A playlist with at least five images and three videos, a layout with a clock app and a ticker, and a schedule that switches between them every hour.
2. Every 10 minutes the agent logs a line that starts with `Health:`. Save them, with the memory of the browser:
   ```bash
   while sleep 600; do
     echo "$(date -Is) $(free -m | awk '/Mem/{print $3}') MB $(systemctl show -P NRestarts dsignos-agent dsignos-renderer | xargs)"
   done | tee -a soak.txt
   journalctl -t dsignos-agent --since -72h | grep Health: > health.txt
   ```
3. During the test: unplug the network for an hour, pull the power once while playing and once during a download, and unplug HDMI for a minute.
4. Compare the number of playback events in the database with what the playlist should have given.

Pass: `NRestarts` only goes up through what you did, memory after the first hour does not keep growing (less than 10% between hour 1 and hour 72), the picture never freezes, the queue empties after the network returns and no event is missing or double.

### Remote control
- Take a screenshot while a 1080p video plays. It must show the video and not a black area, and the video must not stutter.
- Set the volume to 0, 50 and 100, and restart the device in between.
- Go back to an earlier version and forward again.

### Television and opening hours
- For each brand of television: off, on, and to HDMI 2 and back. Note the brand and whether CEC had to be switched on in its menu.
- Is the television off within half a minute after closing time, and does it stay off? Does the player go on after the television comes back?
- A television that turns off its HDMI port when it sleeps: does the browser survive that?
- A monitor with "no signal": does it sleep, and does the picture come back?
- Turn the television on with the remote control after closing time: it must stay on.
- The volume at the start and the end of a moment.
- A new video in the afternoon with downloading at night: it must play the next morning.

### Wifi with a phone
- A new player without a cable: do both codes work with an iPhone and with an Android phone? A phone can warn that this network has no internet, and must stay on it.
- A wrong password, and then the right one.
- Pull the plug of the router and the player, and put both back: the player must find the known network by itself.

### Other
- Pi 5 with 4 GB and 8 GB, microSD and NVMe.
- Full disk and a damaged file in the cache.
- `pkill -STOP chromium`: the picture must be back within about two minutes.
- Start without network, and with a clock that is wrong.
- The change to and from daylight saving time.
- An advertisement between two videos: no black moment, and the report has the same number of plays as somebody counted.
- A ticker beside a video: both must move evenly. Try the three speeds, on 1080p.
- A menu with many products on a TV: can somebody at the counter read it, and does a happy hour start on time?
- Fade and slide between two videos, and a layout with several videos in a playlist: is it smooth, and does memory stay level overnight?
- A web page, a stream and a webcam, each for a night: does memory stay level, and does the picture come back after the network was away?
- A webcam and an HDMI stick, with sound, also when it is pulled out and put back.
- Own music and radio over HDMI, with a video and an advertisement on the screen: only the music is heard.
- A web page with `http://192.168.1.1` or `http://127.0.0.1:8750` in it: both must stay closed (`chromium-policy.json`).
- A touch screen, upright and on its side: does a touch arrive where the finger is, does leafing work, and is it quick with a hundred photos?
- A button and a motion sensor on the pins, and a USB button: one press shows the content once, and movement keeps it there.
- Two and four screens in sync for a night, by cable and by wifi. Film a clock with seconds or a video with numbers in slow motion, and note the difference. Pull one plug and see how soon it is in step again.
- A video wall with a 1080p video: is the line between two screens straight, does nothing tear, and is steering the speed of a video not visible or audible?
- 4K HEVC only when it is needed. The media library refuses it now (ADR-023).

## Known limits
- Apps need software 0.9. Older players skip them, and leave their zone in a layout empty. A menu needs 0.10.
- Web pages, streams, cameras and music need 0.13. Older players skip them and stay silent. Except for own music, they need a connection.
- Touch, buttons, sensors, catalogues, albums and playing in sync need 0.14. Older players show the rest.
- Screens in sync drift apart slowly without a connection, by the difference between their clocks. The connection corrects it.
- Each television adds its own delay, which the player cannot know.
- The sound of a web page cannot be switched off, and the volume does not count for it.
- Texts and shapes in a layout need 0.12. Older players leave them out and show the rest.
- Items with conditions, nested playlists and layouts, tags, shuffle and transitions need 0.11. Older players skip those items, or play in the normal order without a transition. Takeovers and monthly or yearly schedules work on all of them.
- Without a connection, a menu shows the prices and sold out dishes of the last contact.
- Apps are not in the playback log and not in reports.
- A manifest becomes active as a whole. An emergency message therefore waits until large new content of another schedule has arrived.
- Videos have sound only in a playlist that fills the screen, and without background music. In a zone, only a stream or camera can have sound.
- A screenshot is drawn by the page itself. It does not show whether the television is on (ADR-038).
- Without a connection, an advertisement that was withdrawn plays on until the connection returns or the booking ends.
- Opening hours, control of the television, moments, downloading at night and wifi with a phone need 0.19. Older players are always on.
- Nothing knows about holidays outside Belgium.
- The server divides an advertisement over screens without looking at their opening hours. A player that is on for a short time tries to do its share in that time.
- Updating the player from the dashboard does not exist yet.
- When `MANIFEST_SIGNING_SECRET` changes, every player has to be paired again. Until then they keep playing what they have.
