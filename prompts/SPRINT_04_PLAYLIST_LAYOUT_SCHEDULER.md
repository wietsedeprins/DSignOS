# Sprint 04 — Playlists, layouts & scheduler

## Doel
Content samenstellen en automatisch aan schermen toewijzen.

## Taken
- Playlist CRUD + reorder + duration overrides.
- Layout editor MVP: fixed canvas, zones, each zone references media/playlist/app.
- Responsive preview for landscape/portrait.
- Schedule model with UTC dates, IANA timezone, recurrence rules and target players/groups.
- Deterministic precedence: emergency > scheduled > default > fallback.
- Calendar UI day/week view.
- Validate schedule overlap and publish warnings.
- Add versioning and immutable published snapshots.
- Tests for DST transitions Europe/Brussels, recurrence and priority.

## Acceptatie
- Een playlist kan aan een scherm of groep toegewezen worden.
- Scheduling is deterministic and timezone-correct.
- Published snapshots cannot be mutated in place.
