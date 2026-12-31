import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { PlaybackEvent } from '@dsignos/contracts';
import {
  type AdOffer,
  type Manifest,
  type ManifestAd,
  PLAIN_DEVICE,
} from '@dsignos/player-protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Ads } from '../src/ads.js';
import { Program } from '../src/program.js';
import { Store } from '../src/store.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** A Monday in winter, midnight in Brussels. */
const MONDAY = Date.parse('2027-01-03T23:00:00.000Z');
const iso = (time: number) => new Date(time).toISOString();

const [placementId, playlistId, layoutId] = [randomUUID(), randomUUID(), randomUUID()];
const image = (durationMs = 10_000) => ({
  ...{ mediaId: randomUUID(), mimeType: 'image/png' as const, sha256: randomUUID() },
  ...{ sizeBytes: 1, width: 1, height: 1, durationMs },
});

/** From nine to five on every day of a week, unless told otherwise. */
const booking = (changes: Partial<ManifestAd> = {}): ManifestAd => ({
  ...{ id: randomUUID(), campaignId: randomUUID(), placementId },
  rule: {
    timezone: 'Europe/Brussels',
    ...{ startsAt: iso(MONDAY + 9 * HOUR), endsAt: iso(MONDAY + 17 * HOUR) },
    recurrence: { weekdays: [1, 2, 3, 4, 5, 6, 7], until: '2027-01-10' },
  },
  creatives: [{ ...image(), creativeId: randomUUID() }],
  ...{ maxPlaysPerDay: null, share: null },
  ...changes,
});
const share = (plays: number, played = 0, since = MONDAY) => ({ plays, played, since: iso(since) });

const programWith = (ads: ManifestAd[], changes: Partial<Manifest> = {}) =>
  new Program({
    ...{ schemaVersion: 1, playerId: randomUUID(), version: 7, issuedAt: iso(MONDAY) },
    timezone: 'Europe/Brussels',
    program: [
      {
        ...{ id: randomUUID(), level: 'fallback', priority: 1, createdAt: iso(MONDAY) },
        ...{ rule: null, content: { type: 'playlist', id: playlistId } },
      },
    ],
    playlists: {
      [playlistId]: {
        ...{ schemaVersion: 1, items: [image(), image()] },
        adSlots: [
          { before: 1, placementId },
          { before: 2, placementId },
        ],
      },
    },
    layouts: {},
    ads,
    ...changes,
  });

let directory: string;
let store: Store;
let ads: Ads;
beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), 'dsignos-'));
  store = new Store(directory);
  ads = new Ads(store);
});
afterEach(async () => {
  store.close();
  await rm(directory, { recursive: true });
});

const ask = (program: Program, now: number, zone = 0): AdOffer | null =>
  ads.offer(program, { placementId, zone, key: program.at(now)?.key ?? '' }, now);

function report(
  program: Program,
  { eventId, ad, item }: AdOffer,
  startedAt: number,
  result: PlaybackEvent['result'] = 'completed',
): void {
  const event: PlaybackEvent = {
    ...{ eventId, manifestVersion: 7, contentType: 'playlist', contentId: playlistId },
    ...{ mediaId: item.mediaId, result, errorCode: result === 'error' ? 'load' : null, ad },
    ...{ startedAt: iso(startedAt), endedAt: iso(startedAt + 10_000) },
  };
  ads.played(event, store.addEvent(event), program);
}

/** How a page behaves: it asks every `every`, and shows what it gets. Answers how often. */
function run(program: Program, from: number, to: number, every = MINUTE): Map<string, number> {
  const counts = new Map<string, number>();
  for (let now = from; now < to; now += every) {
    const offer = ask(program, now);
    if (!offer) continue;
    report(program, offer, now);
    const id = offer.ad.bookingId;
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

describe('a place for advertisements', () => {
  it('stands between the items, also in a layout, but not during an emergency', () => {
    const zone = { name: 'Zone', x: 0, y: 0, width: 1, height: 1, fit: 'cover' as const };
    const entry = { priority: 1, createdAt: iso(MONDAY), rule: null };
    const kinds = (level: 'fallback' | 'emergency', type: 'playlist' | 'layout') => {
      const content = { type, id: type === 'layout' ? layoutId : playlistId };
      const playing = programWith([], {
        program: [{ ...entry, id: randomUUID(), level, content }],
        layouts: {
          [layoutId]: {
            ...{ schemaVersion: 1, width: 1, height: 1, background: '#000000' },
            zones: [{ ...zone, content: { type: 'playlist', playlistId } }],
          },
        },
      }).at(MONDAY);
      return playing?.content.zones[0]?.items.map(({ kind }) => kind);
    };
    for (const type of ['playlist', 'layout'] as const) {
      expect(kinds('fallback', type)).toEqual(['image', 'ad', 'image', 'ad']);
      expect(kinds('emergency', type)).toEqual(['image', 'image']);
    }
  });

  it('stays empty without a booking, and when the content has changed', () => {
    expect(ask(programWith([]), MONDAY + 10 * HOUR)).toBeNull();
    expect(
      ask(programWith([booking({ placementId: randomUUID() })]), MONDAY + 10 * HOUR),
    ).toBeNull();
    const program = programWith([booking()]);
    const old = { placementId, zone: 0, key: 'something else' };
    expect(ads.offer(program, old, MONDAY + 10 * HOUR)).toBeNull();
    expect(ads.offer(null, old, MONDAY + 10 * HOUR)).toBeNull();
  });

  it('gives what the page needs to show and to report', () => {
    const ad = booking();
    const [creative] = ad.creatives;
    expect(ask(programWith([ad]), MONDAY + 10 * HOUR)).toMatchObject({
      ...{ manifestVersion: 7, startBefore: MONDAY + 17 * HOUR - 10_000 },
      item: { url: `/media/${creative?.sha256}`, kind: 'image', durationMs: 10_000 },
      ad: { bookingId: ad.id, campaignId: ad.campaignId, creativeId: creative?.creativeId },
    });
  });
});

describe('a booking', () => {
  it('plays only within its days and hours, from start to end', () => {
    const program = programWith([booking()]);
    const plays = (time: number) => ask(program, time) !== null;
    expect(plays(MONDAY + 9 * HOUR - 1)).toBe(false);
    expect(plays(MONDAY + 9 * HOUR)).toBe(true);
    expect(plays(MONDAY + 17 * HOUR - 10_001)).toBe(true);
    // It would go on after five.
    expect(plays(MONDAY + 17 * HOUR - 10_000)).toBe(false);
    expect(plays(MONDAY + 6 * DAY + 10 * HOUR)).toBe(true);
    expect(plays(MONDAY + 7 * DAY + 10 * HOUR)).toBe(false);
  });

  it('takes turns with others, and so do its images', () => {
    const creatives = [1, 2, 3].map(() => ({ ...image(), creativeId: randomUUID() }));
    const [a, b] = [booking({ creatives }), booking()];
    const program = programWith([a, b]);
    const start = MONDAY + 9 * HOUR;
    expect([...run(program, start, start + HOUR).values()]).toEqual([30, 30]);
    const shown = store.events(100).flatMap(({ ad }) => (ad?.bookingId === a.id ? [ad] : []));
    const times = creatives.map((it) => shown.filter((ad) => ad.creativeId === it.creativeId));
    expect(times.map(({ length }) => length)).toEqual([10, 10, 10]);
  });

  it('respects the most per day, by the calendar of the booking', () => {
    const ad = booking({ maxPlaysPerDay: 5 });
    const program = programWith([ad]);
    expect(run(program, MONDAY, MONDAY + DAY).get(ad.id)).toBe(5);
    expect(run(program, MONDAY + DAY, MONDAY + 3 * DAY).get(ad.id)).toBe(10);
  });

  it('spreads its share evenly over the booked hours, and never goes past it', () => {
    const ad = booking({ share: share(70) });
    const program = programWith([ad]);
    for (let day = 0; day < 7; day++) {
      const noon = MONDAY + day * DAY + 13 * HOUR;
      const morning = run(program, noon - 13 * HOUR, noon).get(ad.id) ?? 0;
      const afternoon = run(program, noon, noon + 11 * HOUR).get(ad.id) ?? 0;
      expect(morning + afternoon).toBeGreaterThanOrEqual(9);
      expect(morning + afternoon).toBeLessThanOrEqual(11);
      expect(Math.abs(morning - afternoon)).toBeLessThanOrEqual(1);
    }
    expect(store.countEvents()).toBe(70);
  });

  it('makes up for the time that the screen was off', () => {
    const ad = booking({ share: share(70) });
    const from = MONDAY + 6 * DAY;
    expect(run(programWith([ad]), from, from + DAY).get(ad.id)).toBe(70);
  });

  it('remembers after a power cut how often it has played', () => {
    const ad = booking({ maxPlaysPerDay: 5, share: share(8) });
    const program = programWith([ad]);
    const late = MONDAY + 5 * DAY;
    expect(run(program, late, late + DAY).get(ad.id)).toBe(5);
    store.close();
    store = new Store(directory);
    ads = new Ads(store);
    expect(run(program, late, late + DAY).get(ad.id)).toBeUndefined();
    expect(run(program, late + DAY, late + 2 * DAY).get(ad.id)).toBe(3);
  });

  it('goes on from what an earlier device had played', () => {
    const since = MONDAY + 6 * DAY;
    const ad = booking({ share: share(10, 7, since) });
    expect(run(programWith([ad]), since, since + DAY).get(ad.id)).toBe(3);
  });

  it('counts only what was shown until the end, and every report once', () => {
    const ad = booking({ maxPlaysPerDay: 1 });
    const program = programWith([ad]);
    const now = MONDAY + 10 * HOUR;
    for (const result of ['interrupted', 'error'] as const) {
      const offer = ask(program, now);
      expect(offer).not.toBeNull();
      if (offer) report(program, offer, now, result);
    }
    const offer = ask(program, now);
    if (!offer) throw new Error('No offer');
    report(program, offer, now);
    report(program, offer, now);
    expect(store.adCounts(ad.id, '2027-01-04', 0)).toEqual({ total: 1, today: 1 });
    expect(ask(program, now)).toBeNull();
  });

  it('does not promise the last play twice, but takes back what was never shown', () => {
    const program = programWith([booking({ maxPlaysPerDay: 1 })]);
    const now = MONDAY + 10 * HOUR;
    expect(ask(program, now, 0)).not.toBeNull();
    // Two zones side by side, and the one item ahead in the same zone.
    expect(ask(program, now, 1)).toBeNull();
    expect(ask(program, now, 0)).toBeNull();
    // Something else played in between, so the offer of that time is worth nothing.
    ads.offer(program, { placementId, zone: 0, key: 'emergency' }, now);
    expect(ask(program, now, 0)).not.toBeNull();
  });
});

it('keeps everything when the software of an earlier version is replaced', () => {
  store.savePending({ credential: 'secret', manifestKey: 'key' });
  store.close();
  const db = new DatabaseSync(path.join(directory, 'state/player.db'));
  db.exec(
    'DROP TABLE ad_totals; DROP TABLE ad_days; DROP TABLE app_feeds; PRAGMA user_version = 1;',
  );
  db.close();
  store = new Store(directory);
  expect(store.pending).toEqual({ credential: 'secret', manifestKey: 'key' });
  store.countAd('booking', '2027-01-04', MONDAY);
  expect(store.adCounts('booking', '2027-01-04', 0)).toEqual({ total: 1, today: 1 });
});

describe('a share on a screen with opening hours', () => {
  it('is spread over the hours in which it is on, so nothing piles up while it is off', () => {
    // Booked from nine to five, and open from one: half of every booked day.
    const device = {
      ...PLAIN_DEVICE,
      hours: {
        week: [{ weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '13:00', endTime: '22:00' }],
        ...{ holidays: 'usual' as const, exceptions: [] },
      },
    };
    const [ad] = programWith([booking({ share: share(700) })], { device }).ads;
    const allowed = [9, 13, 15, 17, 24 + 13].map((hour) => ad?.allowedAt(MONDAY + hour * HOUR));
    expect(allowed).toEqual([0, 0, 50, 100, 100]);
  });
});
