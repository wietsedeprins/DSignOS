import { createHash } from 'node:crypto';
import {
  type ContentRef,
  type LayoutSnapshot,
  mediaKindOf,
  type MediaMimeType,
  type PlaylistSnapshot,
  type ScreenApp,
  screenAppSchema,
} from '@dsignos/contracts';
import type {
  Manifest,
  ManifestAd,
  ScreenAdSlot,
  ScreenAppItem,
  ScreenContent,
  ScreenItem,
  ScreenZone,
} from '@dsignos/player-protocol';
import { type Candidate, occurrences, program, type Rule } from '@dsignos/scheduling';

/** The clock of layouts that were published before clocks had settings. */
const PLAIN_CLOCK: ScreenApp = {
  type: 'clock',
  settings: {
    ...{ language: 'nl', color: '#ffffff', accent: '#ffffff', background: null },
    ...{ face: 'digital', show: 'time', seconds: false, timezone: null, title: '' },
  },
};

type Item = ScreenItem | ScreenAppItem | ScreenAdSlot;

/** An image in a zone stays, but the playback log gets a line now and then. */
const STILL_MS = 60 * 60_000;
const LOOK_AHEAD = 60_000;
const DAY = 24 * 60 * 60_000;

type Choice = Candidate & { content: ContentRef };

/** A booking from the manifest, prepared to answer again and again whether it may play. */
export class BookedAd {
  readonly id: string;
  readonly campaignId: string;
  readonly placementId: string;
  readonly maxPlaysPerDay: number | null;
  readonly share: ManifestAd['share'];
  readonly creatives: { id: string; item: ScreenItem; durationMs: number }[];
  readonly rule: Rule & { endsAt: Date };
  /** The hours in which the share must be played, from the moment that it was calculated. */
  private readonly hours: { start: number; end: number }[];

  constructor({ creatives, rule, ...ad }: ManifestAd) {
    this.id = ad.id;
    this.campaignId = ad.campaignId;
    this.placementId = ad.placementId;
    this.maxPlaysPerDay = ad.maxPlaysPerDay;
    this.share = ad.share;
    this.creatives = creatives.map(({ creativeId, durationMs, ...media }) => ({
      ...{ id: creativeId, durationMs, item: toItem(media, durationMs) },
    }));
    this.rule = { ...rule, startsAt: new Date(rule.startsAt), endsAt: new Date(rule.endsAt) };
    const since = ad.share ? new Date(ad.share.since) : this.rule.startsAt;
    // The last date is a local one, and the last hours can go on until the day after it.
    const last = new Date(Date.parse(rule.recurrence.until) + 3 * DAY);
    this.hours = ad.share
      ? occurrences(this.rule, since, last).map(({ start, end }) => ({
          start: Math.max(start.getTime(), since.getTime()),
          end: end?.getTime() ?? start.getTime(),
        }))
      : [];
  }

  /** The booked hours that go on at this moment. */
  spanAt(time: number): { end: number } | null {
    const [span] = occurrences(this.rule, new Date(time), new Date(time + 1));
    return span?.end ? { end: span.end.getTime() } : null;
  }

  /**
   * How often it may have played on this device by now. The share is spread evenly over the booked
   * hours. What was missed, because the screen was off or busy, is made up for as soon as possible.
   */
  allowedAt(time: number): number {
    if (!this.share) return Infinity;
    const { plays, played } = this.share;
    const length = (until: number) =>
      this.hours.reduce(
        (sum, { start, end }) => sum + Math.max(0, Math.min(end, until) - start),
        0,
      );
    const all = length(Infinity);
    if (all === 0) return played;
    return Math.min(plays, played + Math.ceil(((plays - played) * length(time)) / all));
  }
}

/** A manifest, prepared to answer again and again what plays at a given moment. */
export class Program {
  readonly ads: BookedAd[];
  private readonly apps = new Map<string, ScreenApp>();
  private readonly choices: Choice[];
  private readonly contents = new Map<string, { key: string; content: ScreenContent }>();

  /** Throws when the manifest cannot be used, so that this shows before it replaces another one. */
  constructor(readonly manifest: Manifest) {
    this.choices = manifest.program.map(({ createdAt, rule, ...entry }) => ({
      ...entry,
      createdAt: new Date(createdAt),
      rule: rule && {
        ...rule,
        startsAt: new Date(rule.startsAt),
        endsAt: rule.endsAt === null ? null : new Date(rule.endsAt),
      },
    }));
    for (const [id, app] of Object.entries(manifest.apps ?? {})) {
      // A newer server can have apps that this player does not know. The rest must play on.
      const known = screenAppSchema.safeParse(app);
      if (known.success) this.apps.set(id, known.data);
    }
    for (const choice of this.choices) this.contentOf(choice);
    this.ads = (manifest.ads ?? []).map((ad) => new BookedAd(ad));
    // Fails on a time zone that this device does not know.
    new Intl.DateTimeFormat('nl-BE', { timeZone: manifest.timezone });
    this.at(Date.now());
  }

  get isEmpty(): boolean {
    return this.choices.length === 0;
  }

  /** Null when nothing is planned at this moment. */
  at(time: number): { key: string; content: ScreenContent } | null {
    const [now] = program(this.choices, new Date(time), new Date(time + LOOK_AHEAD));
    return now?.candidate ? this.contentOf(now.candidate) : null;
  }

  private contentOf({ content: ref, level }: Choice) {
    // During an emergency there are no advertisements.
    const withAds = level !== 'emergency';
    const id = `${ref.type}/${ref.id}/${withAds}`;
    let found = this.contents.get(id);
    if (!found) {
      const content =
        ref.type === 'layout' ? this.layout(ref.id, withAds) : this.playlist(ref.id, withAds);
      const key = createHash('sha256').update(JSON.stringify(content)).digest('hex');
      this.contents.set(id, (found = { key, content }));
    }
    return found;
  }

  private playlist(id: string, withAds: boolean): ScreenContent {
    const zone: ScreenZone = {
      ...{ x: 0, y: 0, width: 1, height: 1, fit: 'contain', muted: false },
      items: this.items(id, withAds),
    };
    return { type: 'playlist', id, canvas: null, zones: [zone] };
  }

  private layout(id: string, withAds: boolean): ScreenContent {
    const layout = present(this.manifest.layouts[id]);
    const { width, height, background, appZones = [] } = layout;
    const zones: ScreenZone[] = layout.zones.map(({ content, ...zone }) =>
      toZone(zone, this.zoneItems(content, withAds)),
    );
    for (const { at, appId, ...zone } of appZones) {
      zones.splice(at, 0, toZone(zone, this.appItem(appId, STILL_MS)));
    }
    return {
      type: 'layout',
      id,
      canvas: { width, height, background },
      zones,
    };
  }

  private zoneItems(content: LayoutSnapshot['zones'][number]['content'], withAds: boolean): Item[] {
    if (content.type === 'app') {
      return [{ kind: 'app', appId: content.app, app: PLAIN_CLOCK, durationMs: STILL_MS }];
    }
    if (content.type === 'playlist') return this.items(content.playlistId, withAds);
    const { media } = content;
    const durationMs = mediaKindOf(media.mimeType) === 'image' ? STILL_MS : null;
    return [toItem(media, durationMs)];
  }

  /** Empty for an app that this player does not know. */
  private appItem(appId: string, durationMs: number): ScreenAppItem[] {
    const app = this.apps.get(appId);
    return app ? [{ kind: 'app', appId, app, durationMs }] : [];
  }

  private items(playlistId: string, withAds: boolean): Item[] {
    const playlist: PlaylistSnapshot = present(this.manifest.playlists[playlistId]);
    const { items, adSlots = [], apps = [] } = playlist;
    const slotsBefore = (index: number): ScreenAdSlot[] =>
      adSlots
        .filter(({ before }) => before === index)
        .map(({ placementId }) => ({ kind: 'ad', placementId }));
    const all: Item[][] = [
      ...items.flatMap((item, index) => [...slotsBefore(index), toItem(item, item.durationMs)]),
      ...slotsBefore(items.length),
    ].map((item) => [item]);
    // One place each, also when the app is unknown, so that the places after it stay right.
    for (const { at, appId, durationMs } of apps)
      all.splice(at, 0, this.appItem(appId, durationMs));
    return all.flat().filter(({ kind }) => withAds || kind !== 'ad');
  }
}

function toItem(
  media: { mediaId: string; sha256: string; mimeType: MediaMimeType },
  durationMs: number | null,
): ScreenItem {
  const { mediaId, sha256, mimeType } = media;
  return { mediaId, url: `/media/${sha256}`, kind: mediaKindOf(mimeType), durationMs };
}

function toZone(
  { x, y, width, height, fit }: Omit<ScreenZone, 'muted' | 'items'>,
  items: Item[],
): ScreenZone {
  return { x, y, width, height, fit, muted: true, items };
}

function present<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('The manifest refers to content that it does not hold');
  return value;
}
