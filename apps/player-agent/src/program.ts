import { createHash } from 'node:crypto';
import {
  type ContentRef,
  DEFAULT_IDLE_SECONDS,
  entriesOf,
  isMusic,
  type LayoutEntry,
  type MediaMimeType,
  type PlaylistEntry,
  type PlaylistSnapshot,
  type ScreenApp,
  screenAppSchema,
  type When,
  type ZoneAction,
  zonesOf,
} from '@dsignos/contracts';
import {
  type Manifest,
  type ManifestAd,
  PLAIN_DEVICE,
  type ScreenAppItem,
  type ScreenCanvas,
  type ScreenContent,
  type ScreenEntry,
  type ScreenItem,
  type ScreenList,
  type ScreenMusic,
  type ScreenSync,
  type ScreenTrigger,
  type ScreenZone,
  TAKEOVER_PRIORITY,
} from '@dsignos/player-protocol';
import { type Candidate, occurrences, openSpans, program, type Rule } from '@dsignos/scheduling';

/** The clock of layouts that were published before clocks had settings. */
const PLAIN_CLOCK: ScreenApp = {
  type: 'clock',
  settings: {
    ...{ language: 'nl', color: '#ffffff', accent: '#ffffff', background: null },
    ...{ face: 'digital', show: 'time', seconds: false, timezone: null, title: '' },
  },
};

/** An image in a zone stays, but the playback log gets a line now and then. */
const STILL_MS = 60 * 60_000;
const LOOK_AHEAD = 60_000;
const DAY = 24 * 60 * 60_000;

type Choice = Candidate & { content: ContentRef };
type Shown = { key: string; content: ScreenContent; music: ScreenMusic | null };
type Now = Shown & { urgent: boolean; sync: ScreenSync | null };

type Opening = (from: Date, to: Date) => { start: Date; end: Date }[];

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

  /** `open` is when the screen is on, or null for always. */
  constructor({ creatives, rule, ...ad }: ManifestAd, open: Opening | null = null) {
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
    const booked = ad.share
      ? occurrences(this.rule, since, last).map(({ start, end }) => ({
          start: Math.max(start.getTime(), since.getTime()),
          end: end?.getTime() ?? start.getTime(),
        }))
      : [];
    // Without this, everything of the closed hours would come at once in the morning.
    this.hours = open ? overlap(booked, open(since, last)) : booked;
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
  private readonly contents = new Map<string, Shown>();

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
    const { hours } = manifest.device ?? PLAIN_DEVICE;
    const open: Opening | null =
      hours && ((from, to) => openSpans(hours, manifest.timezone, from, to));
    this.ads = (manifest.ads ?? []).map((ad) => new BookedAd(ad, open));
    // Fails on a time zone that this device does not know.
    new Intl.DateTimeFormat('nl-BE', { timeZone: manifest.timezone });
    this.at(Date.now());
  }

  get isEmpty(): boolean {
    return this.choices.length === 0;
  }

  /** What goes before everything else at this moment. */
  urgencyAt(time: number): 'emergency' | 'takeover' | null {
    if (!this.at(time)?.urgent) return null;
    const [now] = program(this.choices, new Date(time), new Date(time + LOOK_AHEAD));
    return now?.candidate?.level === 'emergency' ? 'emergency' : 'takeover';
  }

  /** Null when nothing is planned at this moment. */
  at(time: number): Now | null {
    const [now] = program(this.choices, new Date(time), new Date(time + LOOK_AHEAD));
    if (!now?.candidate) return null;
    const { level, priority } = now.candidate;
    return {
      ...this.contentOf(now.candidate),
      urgent: level === 'emergency' || (level === 'scheduled' && priority === TAKEOVER_PRIORITY),
      sync: this.manifest.sync ?? null,
    };
  }

  /** The buttons and sensors that have something to show. */
  get triggers(): ScreenTrigger[] {
    return (this.manifest.triggers ?? []).filter(({ content }) => holds(this.manifest, content));
  }

  /**
   * What a visitor or a button asks for, without advertisements. Null when it was never published.
   * The music goes on, so then the rest is silent.
   */
  open(ref: ContentRef, time: number): ScreenContent | null {
    if (!holds(this.manifest, ref)) return null;
    const silent = this.at(time)?.music != null;
    return new Contents(this.manifest, this.apps, { withAds: false, silent }).of(ref);
  }

  private contentOf({ content: ref, level }: Choice) {
    // During an emergency there are no advertisements, and in sync all screens show the same.
    const { sync = null } = this.manifest;
    const withAds = level !== 'emergency' && sync === null;
    const id = `${ref.type}/${ref.id}/${withAds}`;
    let found = this.contents.get(id);
    if (!found) {
      const music = this.musicOf(ref);
      const options = { withAds, silent: music !== null };
      const content = new Contents(this.manifest, this.apps, options).of(ref);
      const key = createHash('sha256')
        .update(JSON.stringify(sync ? { content, sync } : content))
        .digest('hex');
      this.contents.set(id, (found = { key, content, music }));
    }
    return found;
  }

  private musicOf({ type, id }: ContentRef): ScreenMusic | null {
    const { playlists, layouts, music = {} } = this.manifest;
    const { musicAppId } = present(type === 'playlist' ? playlists[id] : layouts[id]);
    const app = musicAppId && this.apps.get(musicAppId);
    if (!app) return null;
    if (app.type === 'radio') return { kind: 'radio', url: app.settings.url };
    if (app.type !== 'music') return null;
    const urls = (music[musicAppId] ?? []).map(({ sha256 }) => `/media/${sha256}`);
    return urls.length > 0 ? { kind: 'tracks', urls, shuffle: app.settings.shuffle } : null;
  }
}

/** Collects one playlist or layout, with everything in it. */
class Contents {
  private readonly lists: ScreenContent['lists'] = {};
  private readonly layouts: ScreenContent['layouts'] = {};
  /** What is being collected, to leave out something that would lead back to itself. */
  private readonly open = new Set<string>();

  constructor(
    private readonly manifest: Manifest,
    private readonly apps: ReadonlyMap<string, ScreenApp>,
    private readonly options: { withAds: boolean; silent: boolean },
  ) {}

  of({ type, id }: ContentRef): ScreenContent {
    const canvas = type === 'layout' ? this.layout(id) : this.fullScreen(id);
    return { type, id, ...canvas, lists: this.lists, layouts: this.layouts };
  }

  private fullScreen(id: string): ScreenCanvas {
    const zone: ScreenZone = {
      ...{ x: 0, y: 0, width: 1, height: 1, fit: 'contain', muted: this.options.silent },
      ...{ ...this.playlist(id), action: null },
    };
    return { canvas: null, zones: [zone], idleMs: DEFAULT_IDLE_SECONDS * 1_000 };
  }

  private layout(id: string): ScreenCanvas {
    const layout = present(this.manifest.layouts[id]);
    const { width, height, background, fonts = [], idleSeconds = DEFAULT_IDLE_SECONDS } = layout;
    const urls = new Map(fonts.map(({ mediaId, sha256 }) => [mediaId, `/media/${sha256}`]));
    const zones = zonesOf(layout).map((zone): ScreenZone => ({
      ...toZone(zone, this.inZone(zone, urls)),
      action: this.actionOf(zone),
    }));
    return { canvas: { width, height, background }, zones, idleMs: idleSeconds * 1_000 };
  }

  /** A touch does nothing when what it opens was not published. */
  private actionOf({ action }: LayoutEntry): ZoneAction | null {
    if (!action || (action.type === 'show' && !holds(this.manifest, action.content))) return null;
    return action;
  }

  private inZone(zone: LayoutEntry, fontUrls: ReadonlyMap<string, string>): Playing {
    switch (zone.type) {
      case 'media':
        return still([toItem(zone.media, stillFor(zone.media), zone.when)]);
      case 'playlist':
        return this.playlist(zone.playlistId);
      case 'app':
        return still(this.appItem(zone.appId, STILL_MS, []));
      case 'clock':
        return still([
          {
            ...{ kind: 'app', appId: 'clock', app: PLAIN_CLOCK, pictures: [] },
            durationMs: STILL_MS,
          },
        ]);
      case 'element': {
        const { element, width, height } = zone;
        const fontUrl = (element.type === 'text' && fontUrls.get(element.font)) || null;
        const item = { kind: 'element' as const, element, width, height, fontUrl };
        return still([{ ...item, durationMs: STILL_MS }]);
      }
    }
  }

  private playlist(id: string): Playing {
    const playlist: PlaylistSnapshot = present(this.manifest.playlists[id]);
    const key = `playlist/${id}`;
    this.open.add(key);
    const items = entriesOf(playlist).flatMap((entry) => this.entry(entry));
    this.open.delete(key);
    return {
      // Every screen would make its own order.
      ...{ items, shuffle: !this.manifest.sync && (playlist.shuffle ?? false) },
      transition: playlist.transition ?? 'none',
    };
  }

  /** Nothing for what this player does not know, or may not show. */
  private entry(entry: PlaylistEntry): ScreenEntry[] {
    switch (entry.type) {
      case 'ad':
        return this.options.withAds ? [{ kind: 'ad', placementId: entry.placementId }] : [];
      case 'media':
        return [toItem(entry.media, entry.durationMs, entry.when)];
      case 'app':
        return this.appItem(entry.appId, entry.durationMs, entry.when);
      case 'playlist': {
        const { playlistId: id, when } = entry;
        if (this.open.has(`playlist/${id}`)) return [];
        if (!this.lists[id]) {
          const { items, shuffle } = this.playlist(id);
          this.lists[id] = { items, shuffle };
        }
        return [{ kind: 'list', id, ...limits(when) }];
      }
      case 'layout': {
        const { layoutId: id, durationMs, when } = entry;
        if (this.open.has(`layout/${id}`)) return [];
        if (!this.layouts[id]) {
          this.open.add(`layout/${id}`);
          this.layouts[id] = this.layout(id);
          this.open.delete(`layout/${id}`);
        }
        return [{ kind: 'layout', id, durationMs, ...limits(when) }];
      }
      // The API has replaced these by their media.
      case 'tag':
        return [];
    }
  }

  /** Empty for an app that this player does not know. */
  private appItem(appId: string, durationMs: number, when: When[]): ScreenAppItem[] {
    const app = this.apps.get(appId);
    // Music is not something to look at.
    if (!app || isMusic(app)) return [];
    const pictures = (this.manifest.pictures?.[appId] ?? []).map(({ mediaId, sha256 }) => ({
      ...{ mediaId, url: `/media/${sha256}` },
    }));
    return [{ kind: 'app', appId, app, pictures, durationMs, ...limits(when) }];
  }
}

/** What goes on in one zone. */
type Playing = ScreenList & Pick<ScreenZone, 'transition'>;

const still = (items: ScreenEntry[]): Playing => ({ items, shuffle: false, transition: 'none' });
const stillFor = ({ mimeType }: { mimeType: MediaMimeType }) =>
  mimeType === 'video/mp4' ? null : STILL_MS;
const limits = (when: When[]) => (when.length > 0 ? { when } : {});

function toItem(
  media: { mediaId: string; sha256: string; mimeType: MediaMimeType },
  durationMs: number | null,
  when: When[] = [],
): ScreenItem {
  const { mediaId, sha256, mimeType } = media;
  return {
    ...{ mediaId, url: `/media/${sha256}`, durationMs },
    kind: mimeType === 'video/mp4' ? 'video' : 'image',
    ...limits(when),
  };
}

function toZone(
  zone: Pick<ScreenZone, 'x' | 'y' | 'width' | 'height'> & Partial<Pick<ScreenZone, 'fit'>>,
  playing: Playing,
): Omit<ScreenZone, 'action'> {
  const { x, y, width, height, fit = 'contain' } = zone;
  return { x, y, width, height, fit, muted: true, ...playing };
}

const holds = ({ playlists, layouts }: Manifest, { type, id }: ContentRef): boolean =>
  id in (type === 'playlist' ? playlists : layouts);

function present<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('The manifest refers to content that it does not hold');
  return value;
}

/** What two lists of hours have in common. */
function overlap(hours: { start: number; end: number }[], open: ReturnType<Opening>) {
  return hours.flatMap(({ start, end }) =>
    open.flatMap((span) => {
      const from = Math.max(start, span.start.getTime());
      const to = Math.min(end, span.end.getTime());
      return from < to ? [{ start: from, end: to }] : [];
    }),
  );
}
