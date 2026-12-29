import {
  type AudioSnapshot,
  type ContentRef,
  DEFAULT_IMAGE_MS,
  entriesOf,
  type LayoutSnapshot,
  layoutSnapshotSchema,
  listsOf,
  MAX_TAG_MEDIA,
  type PlaylistEntry,
  type PlaylistSnapshot,
  playlistSnapshotSchema,
  type ScreenApp,
  screenAppSchema,
  type When,
  zoneListsOf,
  zonesOf,
} from '@dsignos/contracts';
import { type Database, Prisma } from '@dsignos/database';
import { type ManifestContent, TAKEOVER_PRIORITY } from '@dsignos/player-protocol';
import {
  addDays,
  type Candidate,
  isFinished,
  occurrences,
  type Rule,
  toInstant,
  toLocal,
} from '@dsignos/scheduling';
import {
  SNAPSHOT_MEDIA,
  taggedMedia,
  toAudioSnapshot,
  toMediaSnapshot,
  toWhen,
} from '../content/usage.js';
import type { PlayerContext } from '../identity/access.js';
import { type Choice, choicesFor } from '../schedules/choices.js';
import { appIdsIn, appsPart, refsIn } from './holds.js';

/** How far ahead a player knows what happens every month or year, also without a connection. */
const MONTHS_AHEAD = 14;

/** Everything that one player may show, from what is planned and published at this moment. */
export async function contentFor(
  tx: Database,
  { tenantId, playerId }: PlayerContext,
): Promise<ManifestContent> {
  const player = await tx.player.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id: playerId } },
    select: {
      ...{ id: true, screenGroupId: true, tags: true },
      location: { select: { timezone: true } },
      tenant: { select: { defaultTimezone: true } },
    },
  });
  const timezone = player.location?.timezone ?? player.tenant.defaultTimezone;
  const now = new Date();
  const choices = (await choicesFor(tx, tenantId, player))
    // What is over would only keep files on the player.
    .filter(({ rule }) => rule === null || !isFinished(rule, now))
    .sort((a, b) => (a.id < b.id ? -1 : 1));

  const today = toLocal(now, timezone).slice(0, 10);
  const loader = new Loader(tx, tenantId, { tags: player.tags, today });
  const shown = await loader.load(choices.map(({ content }) => content));
  const apps = await tx.app.findMany({
    where: { tenantId, id: { in: appIdsIn(shown) } },
    select: { id: true, type: true, settings: true },
  });
  // Not `source`: where the data comes from can be a secret of the customer.
  const byId: Record<string, ScreenApp> = Object.fromEntries(
    apps.map(({ id, type, settings }) => [id, screenAppSchema.parse({ type, settings })]),
  );
  return {
    schemaVersion: 1,
    playerId,
    timezone,
    program: choices.flatMap((choice) => entriesFor(choice, now)),
    ...shown,
    ...appsPart(byId, await musicOf(tx, tenantId, byId)),
  };
}

/** The files behind the apps with music, in the order in which they play. */
async function musicOf(
  tx: Database,
  tenantId: string,
  apps: Record<string, ScreenApp>,
): Promise<Record<string, AudioSnapshot[]>> {
  const lists = Object.entries(apps).flatMap(([id, app]) =>
    app.type === 'music' ? [[id, app.settings.mediaIds] as const] : [],
  );
  if (lists.length === 0) return {};
  const rows = await tx.mediaAsset.findMany({
    where: { tenantId, status: 'ready', id: { in: lists.flatMap(([, ids]) => ids) } },
    select: SNAPSHOT_MEDIA,
  });
  const files = new Map(rows.map((row) => [row.id, toAudioSnapshot(row)]));
  return Object.fromEntries(
    lists.map(([id, ids]) => [id, ids.flatMap((it) => files.get(it) ?? [])] as const),
  );
}

function entriesFor(choice: Choice, now: Date): ManifestContent['program'] {
  const { id, priority, createdAt, content } = choice;
  const level = choice.level === 'takeover' ? 'scheduled' : choice.level;
  const entry = {
    ...{ id, level, createdAt: createdAt.toISOString() },
    // Nothing that somebody plans can have this priority, and older players understand it.
    priority: choice.level === 'takeover' ? TAKEOVER_PRIORITY : priority,
    content: { type: content.type, id: content.id },
  };
  return rulesFor(choice, now).map((rule) => ({ ...entry, rule }));
}

/**
 * A player only knows what happens once or every week. Anything rarer is written out for more than a
 * year. The end of that moves once a month, or every request would make a new version.
 */
function rulesFor({ rule }: Candidate, now: Date): ManifestContent['program'][number]['rule'][] {
  if (rule === null) return [null];
  const { timezone, startsAt, endsAt, recurrence } = rule;
  if (recurrence !== null && !('weekdays' in recurrence)) {
    return occurrences(rule, now, endOfPlan(rule, now)).map(({ start, end }) => ({
      ...{ timezone, startsAt: start.toISOString(), endsAt: end?.toISOString() ?? null },
      recurrence: null,
    }));
  }
  return [
    {
      ...{ timezone, startsAt: startsAt.toISOString(), endsAt: endsAt?.toISOString() ?? null },
      recurrence: recurrence && { weekdays: [...recurrence.weekdays], until: recurrence.until },
    },
  ];
}

function endOfPlan({ timezone }: Rule, now: Date): Date {
  const [year = 0, month = 1] = toLocal(now, timezone).split('-').map(Number);
  const first = new Date(Date.UTC(year, month - 1 + MONTHS_AHEAD, 1)).toISOString().slice(0, 10);
  return toInstant(`${first}T00:00`, timezone);
}

/** Reads what is published, and works out what that means for one screen on one day. */
class Loader {
  private readonly playlists: Record<string, PlaylistSnapshot> = {};
  private readonly layouts: Record<string, LayoutSnapshot> = {};
  private readonly tagged = new Map<string, PlaylistEntry[]>();

  constructor(
    private readonly tx: Database,
    private readonly tenantId: string,
    private readonly screen: { tags: string[]; today: string },
  ) {}

  /** These, and everything that is in them. */
  async load(refs: ContentRef[]): Promise<Pick<ManifestContent, 'playlists' | 'layouts'>> {
    let wanted = refs;
    while (wanted.length > 0) {
      const found = [
        ...(await this.readPlaylists(idsOf('playlist', wanted, this.playlists))),
        ...(await this.readLayouts(idsOf('layout', wanted, this.layouts))),
      ];
      wanted = found.flatMap(refsIn);
    }
    this.silenceWithin(refs);
    await this.applyLimitsOfMedia();
    return { playlists: this.playlists, layouts: this.layouts };
  }

  /** Only what the screen shows as a whole has music, so nothing else brings files for it. */
  private silenceWithin(planned: ContentRef[]): void {
    const isPlanned = (type: ContentRef['type'], id: string) =>
      planned.some((ref) => ref.type === type && ref.id === id);
    for (const [id, playlist] of Object.entries(this.playlists)) {
      if (!isPlanned('playlist', id)) delete playlist.musicAppId;
    }
    for (const [id, layout] of Object.entries(this.layouts)) {
      if (!isPlanned('layout', id)) delete layout.musicAppId;
    }
  }

  private async readPlaylists(ids: string[]): Promise<PlaylistSnapshot[]> {
    if (ids.length === 0) return [];
    const rows = await this.tx.playlist.findMany({
      where: { tenantId: this.tenantId, id: { in: ids } },
      select: { id: true, published: { select: { snapshot: true } } },
    });
    const snapshots: PlaylistSnapshot[] = [];
    for (const { id, published } of rows) {
      const snapshot = playlistSnapshotSchema.parse(published?.snapshot);
      snapshots.push((this.playlists[id] = await this.forScreen(snapshot)));
    }
    return snapshots;
  }

  private async readLayouts(ids: string[]): Promise<LayoutSnapshot[]> {
    if (ids.length === 0) return [];
    const rows = await this.tx.layout.findMany({
      where: { tenantId: this.tenantId, id: { in: ids } },
      select: { id: true, published: { select: { snapshot: true } } },
    });
    return rows.map(
      ({ id, published }) => (this.layouts[id] = layoutSnapshotSchema.parse(published?.snapshot)),
    );
  }

  /** Leaves out what is for other screens or is over, and puts the media in the place of a tag. */
  private async forScreen(snapshot: PlaylistSnapshot): Promise<PlaylistSnapshot> {
    if (!snapshot.more) return snapshot;
    const entries: PlaylistEntry[] = [];
    for (const entry of entriesOf(snapshot)) {
      if (entry.type === 'ad') {
        entries.push(entry);
        continue;
      }
      const { when, screenTags } = entry;
      const isForThis =
        screenTags.length === 0 || screenTags.some((tag) => this.screen.tags.includes(tag));
      if (!isForThis || this.isOver(when)) continue;
      const limits = { when, screenTags: [] };
      if (entry.type === 'tag') {
        const media = await this.mediaWith(entry.tag, entry.durationMs);
        entries.push(...media.map((it) => ({ ...it, ...limits })));
      } else entries.push({ ...entry, ...limits });
    }
    return withEntries(snapshot, entries);
  }

  private async mediaWith(tag: string, imageMs: number | null): Promise<PlaylistEntry[]> {
    const key = `${imageMs ?? ''}/${tag}`;
    let found = this.tagged.get(key);
    if (!found) {
      const rows = await this.tx.mediaAsset.findMany({
        where: taggedMedia(this.tenantId, tag),
        select: SNAPSHOT_MEDIA,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        take: MAX_TAG_MEDIA,
      });
      found = rows.map((row) => ({
        ...{ type: 'media', media: toMediaSnapshot(row), when: [], screenTags: [] },
        durationMs: row.durationMs ?? imageMs ?? DEFAULT_IMAGE_MS,
      }));
      this.tagged.set(key, found);
    }
    return found;
  }

  /** The days and hours of the media itself count everywhere, also in what was published before. */
  private async applyLimitsOfMedia(): Promise<void> {
    const ids = [
      ...Object.values(this.playlists).flatMap((playlist) =>
        entriesOf(playlist).flatMap((it) => (it.type === 'media' ? [it.media.mediaId] : [])),
      ),
      ...Object.values(this.layouts).flatMap(({ zones }) =>
        zones.flatMap(({ content }) => (content.type === 'media' ? [content.media.mediaId] : [])),
      ),
    ];
    const rows = await this.tx.mediaAsset.findMany({
      where: {
        tenantId: this.tenantId,
        id: { in: [...new Set(ids)] },
        when: { not: Prisma.DbNull },
      },
      select: { id: true, when: true },
    });
    const limits = new Map(rows.map(({ id, when }) => [id, toWhen(when)]));
    if (limits.size === 0) return;
    for (const [id, playlist] of Object.entries(this.playlists)) {
      const entries = entriesOf(playlist).map((entry) => {
        const own = entry.type === 'media' ? limits.get(entry.media.mediaId) : null;
        return own && entry.type === 'media' ? { ...entry, when: [...entry.when, own] } : entry;
      });
      this.playlists[id] = withEntries(
        playlist,
        entries.filter((entry) => entry.type === 'ad' || !this.isOver(entry.when)),
      );
    }
    for (const [id, layout] of Object.entries(this.layouts)) {
      this.layouts[id] = this.limitZones(layout, limits);
    }
  }

  private limitZones(layout: LayoutSnapshot, limits: Map<string, When | null>): LayoutSnapshot {
    const { schemaVersion, width, height, background, fonts, musicAppId } = layout;
    const zones = zonesOf(layout).map((zone) => {
      const own = zone.type === 'media' ? limits.get(zone.media.mediaId) : null;
      return own && zone.type === 'media' ? { ...zone, when: [...zone.when, own] } : zone;
    });
    return {
      ...{ schemaVersion, width, height, background },
      ...zoneListsOf(zones.filter((zone) => zone.type !== 'media' || !this.isOver(zone.when))),
      ...(fonts && { fonts }),
      ...(musicAppId && { musicAppId }),
    };
  }

  /** With a day to spare, because the last evening can go on after midnight. */
  private isOver(when: When[]): boolean {
    const yesterday = addDays(this.screen.today, -1);
    return when.some(({ lastDate }) => lastDate !== null && lastDate < yesterday);
  }
}

function withEntries(snapshot: PlaylistSnapshot, entries: PlaylistEntry[]): PlaylistSnapshot {
  const { schemaVersion, shuffle, transition, musicAppId } = snapshot;
  return {
    ...{ schemaVersion, ...listsOf(entries) },
    ...(shuffle && { shuffle }),
    ...(transition && { transition }),
    ...(musicAppId && { musicAppId }),
  };
}

function idsOf(type: ContentRef['type'], refs: ContentRef[], known: object): string[] {
  const ids = refs.filter((ref) => ref.type === type && !(ref.id in known)).map(({ id }) => id);
  return [...new Set(ids)];
}
