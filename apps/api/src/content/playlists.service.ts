import { isDeepStrictEqual } from 'node:util';
import {
  type CreatePlaylist,
  DEFAULT_APP_MS,
  DEFAULT_IMAGE_MS,
  DEFAULT_LAYOUT_MS,
  featuresOfPlaylist,
  listsOf,
  type Page,
  type PageQuery,
  type Playlist,
  type PlaylistDetail,
  type PlaylistEntry,
  type PlaylistSnapshot,
  type SavePlaylistItem,
  type Transition,
  type UpdatePlaylist,
} from '@dsignos/contracts';
import type { Database, Prisma, PrismaClient } from '@dsignos/database';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { requirePlacements } from '../ads/placements.service.js';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { MEDIA_FILES, MediaService } from '../media/media.service.js';
import { requireFeatures } from '../plan/features.js';
import { toPage } from '../validation.js';
import { requireApps, requirePublishedApps, toApp, WITH_FEED } from './apps.service.js';
import { lockNesting, playlistLoop, requireSoundNesting } from './nesting.js';
import {
  contentUsage,
  PUBLISHED,
  requireContents,
  requireMedia,
  SNAPSHOT_MEDIA,
  taggedMedia,
  toMediaSnapshot,
  toPublication,
  toWhen,
  whenColumn,
} from './usage.js';

const IN_ORDER = { orderBy: { position: 'asc' } } as const;

const NAME = { select: { id: true, name: true } } as const;

const PLAYLIST = {
  ...PUBLISHED,
  items: {
    select: {
      ...{ durationMs: true, appId: true, layoutId: true },
      media: { select: { durationMs: true } },
    },
  },
} satisfies Prisma.PlaylistInclude;

type PlaylistRow = Prisma.PlaylistGetPayload<{ include: typeof PLAYLIST }>;

@Injectable()
export class PlaylistsService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly media: MediaService,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string, { cursor, limit }: PageQuery): Promise<Page<Playlist>> {
    const rows = await this.db.playlist.findMany({
      where: { tenantId, ...(cursor === undefined ? {} : { id: { gt: cursor } }) },
      include: PLAYLIST,
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    return toPage(rows, limit, (row) => row.id, toPlaylist);
  }

  async get(tenantId: string, id: string): Promise<PlaylistDetail> {
    const row = await this.db.playlist.findUnique({
      where: { tenantId_id: { tenantId, id } },
      include: {
        ...PUBLISHED,
        items: {
          include: {
            media: { include: MEDIA_FILES },
            app: { include: WITH_FEED },
            placement: { select: { id: true, name: true, durationMs: true } },
            childPlaylist: NAME,
            layout: NAME,
          },
          ...IN_ORDER,
        },
      },
    });
    if (!row) throw notFound();
    const [items, usedIn] = await Promise.all([
      Promise.all(
        row.items.map(async (item) => ({
          media: item.media && (await this.media.toMedia(item.media)),
          app: item.app && toApp(item.app),
          placement: item.placement,
          playlist: item.childPlaylist,
          layout: item.layout,
          tag: item.tag === null ? null : await this.tagged(tenantId, item.tag),
          durationMs: item.durationMs,
          playsMs: playsMs(item),
          when: toWhen(item.when),
          screenTags: item.screenTags,
        })),
      ),
      contentUsage(this.db, tenantId, { type: 'playlist', id }),
    ]);
    const { shuffle, musicAppId } = row;
    const transition = row.transition as Transition;
    return { ...toPlaylist(row), items, shuffle, transition, musicAppId, usedIn };
  }

  private async tagged(tenantId: string, name: string) {
    return { name, count: await this.db.mediaAsset.count({ where: taggedMedia(tenantId, name) }) };
  }

  async create(context: TenantContext, { name }: CreatePlaylist): Promise<Playlist> {
    const { tenantId } = context;
    return this.db.$transaction(async (tx) => {
      const row = await tx.playlist.create({ data: { tenantId, name }, include: PLAYLIST });
      await this.audit.record(tx, context, {
        action: 'playlist.created',
        resourceType: 'playlist',
        resourceId: row.id,
      });
      return toPlaylist(row);
    });
  }

  /** Changes only the draft. Screens keep showing the published version. */
  async update(
    context: TenantContext,
    id: string,
    { items, ...changes }: UpdatePlaylist,
  ): Promise<PlaylistDetail> {
    const { tenantId } = context;
    const key = { tenantId_id: { tenantId, id } };
    const nests = items?.some((item) => 'playlistId' in item || 'layoutId' in item) ?? false;
    await this.db.$transaction(async (tx) => {
      if (nests) await lockNesting(tx, tenantId);
      if (!(await lockPlaylist(tx, tenantId, id))) throw notFound();
      if (items) {
        await requireFeatures(tx, tenantId, featuresOfPlaylist(items));
        await replaceItems(tx, tenantId, id, items);
      }
      if (changes.musicAppId) await requireApps(tx, tenantId, [changes.musicAppId], 'music');
      if (nests) await requireSoundNesting(tx, tenantId);
      await tx.playlist.update({ where: key, data: changes });
      const { shuffle, transition, musicAppId } = changes;
      if (items || [shuffle, transition, musicAppId].some((it) => it !== undefined)) {
        const hasChanges = await differsFromPublished(tx, tenantId, id);
        await tx.playlist.update({ where: key, data: { hasChanges } });
      }
      await this.audit.record(tx, context, {
        action: 'playlist.updated',
        resourceType: 'playlist',
        resourceId: id,
        metadata: { fields: Object.keys({ ...changes, ...(items && { items }) }) },
      });
    });
    return this.get(tenantId, id);
  }

  /** Adds an immutable version, which screens then show. Without changes this does nothing. */
  async publish(context: TenantContext, id: string): Promise<PlaylistDetail> {
    const { tenantId, userId } = context;
    await this.db.$transaction(async (tx) => {
      if (!(await lockPlaylist(tx, tenantId, id))) throw notFound();
      const { hasChanges, published } = await tx.playlist.findUniqueOrThrow({
        where: { tenantId_id: { tenantId, id } },
        select: { hasChanges: true, ...PUBLISHED },
      });
      if (published && !hasChanges) return;
      const { snapshot, entries } = await takeSnapshot(tx, tenantId, id);
      if (entries.every(({ type }) => type === 'ad')) {
        throw new ConflictException('A playlist needs at least one thing to show.');
      }
      const inside = { select: { publishedId: true } } as const;
      const nested = await tx.playlistItem.findMany({
        where: { tenantId, playlistId: id },
        select: { childPlaylist: inside, layout: inside },
      });
      if (
        nested.some((it) => [it.childPlaylist, it.layout].some((ref) => ref?.publishedId === null))
      ) {
        throw new ConflictException('Publish the playlists and layouts in this playlist first.');
      }
      const version = (published?.version ?? 0) + 1;
      const idsIn = (find: (entry: PlaylistEntry) => string | null) => [
        ...new Set(entries.flatMap((entry) => find(entry) ?? [])),
      ];
      const appIds = [
        ...idsIn((it) => (it.type === 'app' ? it.appId : null)),
        ...(snapshot.musicAppId ? [snapshot.musicAppId] : []),
      ];
      await requirePublishedApps(tx, tenantId, appIds);
      const { id: publishedId } = await tx.playlistVersion.create({
        data: {
          ...{ tenantId, playlistId: id, version, snapshot, publishedById: userId },
          mediaIds: idsIn((it) => (it.type === 'media' ? it.media.mediaId : null)),
          placementIds: idsIn((it) => (it.type === 'ad' ? it.placementId : null)),
          appIds,
          playlistIds: idsIn((it) => (it.type === 'playlist' ? it.playlistId : null)),
          layoutIds: idsIn((it) => (it.type === 'layout' ? it.layoutId : null)),
        },
      });
      await tx.playlist.update({
        where: { tenantId_id: { tenantId, id } },
        data: { publishedId, hasChanges: false },
      });
      await this.audit.record(tx, context, {
        action: 'playlist.published',
        resourceType: 'playlist',
        resourceId: id,
        metadata: { version },
      });
    });
    return this.get(tenantId, id);
  }

  async remove(context: TenantContext, id: string): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      // The lock makes a schedule or layout wait that is just being saved with this playlist.
      if (!(await lockPlaylist(tx, tenantId, id))) throw notFound();
      if ((await contentUsage(tx, tenantId, { type: 'playlist', id })).length > 0) {
        throw new ConflictException('This playlist is still in use.');
      }
      await tx.playlist.delete({ where: { tenantId_id: { tenantId, id } } });
      await this.audit.record(tx, context, {
        action: 'playlist.deleted',
        resourceType: 'playlist',
        resourceId: id,
      });
    });
  }
}

async function lockPlaylist(tx: Database, tenantId: string, id: string): Promise<boolean> {
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM playlists WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
  return rows.length > 0;
}

async function replaceItems(
  tx: Database,
  tenantId: string,
  playlistId: string,
  items: SavePlaylistItem[],
): Promise<void> {
  const media = items.flatMap((item) => ('mediaId' in item ? [item] : []));
  const ids = media.map(({ mediaId }) => mediaId);
  await requireMedia(tx, tenantId, ids);
  const places = items.flatMap((item) => ('placementId' in item ? [item.placementId] : []));
  await requirePlacements(tx, tenantId, places);
  const apps = items.flatMap((item) => ('appId' in item ? [item.appId] : []));
  await requireApps(tx, tenantId, apps);
  const playlists = items.flatMap((item) => ('playlistId' in item ? [item.playlistId] : []));
  if (playlists.includes(playlistId)) throw playlistLoop();
  await requireContents(tx, tenantId, 'playlist', playlists);
  const layouts = items.flatMap((item) => ('layoutId' in item ? [item.layoutId] : []));
  await requireContents(tx, tenantId, 'layout', layouts);
  const videos = await tx.mediaAsset.findMany({
    where: { tenantId, id: { in: ids }, durationMs: { not: null } },
    select: { id: true, durationMs: true },
  });
  const lengths = new Map(videos.map((video) => [video.id, video.durationMs]));
  if (media.some((item) => (item.durationMs ?? 0) > (lengths.get(item.mediaId) ?? Infinity))) {
    throw new BadRequestException('A video cannot play longer than it lasts.');
  }
  await tx.playlistItem.deleteMany({ where: { tenantId, playlistId } });
  await tx.playlistItem.createMany({
    data: items.map((item, position) => {
      const place = { tenantId, playlistId, position };
      if ('placementId' in item) return { ...item, ...place };
      const { when, ...rest } = item;
      return {
        ...rest,
        ...('playlistId' in item && { childPlaylistId: item.playlistId }),
        when: whenColumn(when),
        ...place,
      };
    }),
  });
}

async function takeSnapshot(tx: Database, tenantId: string, id: string) {
  const { items, shuffle, transition, musicAppId } = await tx.playlist.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id } },
    select: {
      ...{ shuffle: true, transition: true, musicAppId: true },
      items: { include: { media: { select: SNAPSHOT_MEDIA } }, ...IN_ORDER },
    },
  });
  const entries = items.map((item): PlaylistEntry => {
    const { media, placementId, appId, childPlaylistId, layoutId, tag, screenTags } = item;
    if (placementId) return { type: 'ad', placementId };
    const when = toWhen(item.when);
    const limits = { when: when ? [when] : [], screenTags };
    const durationMs = playsMs(item);
    if (media) return { type: 'media', media: toMediaSnapshot(media), durationMs, ...limits };
    if (appId) return { type: 'app', appId, durationMs, ...limits };
    if (childPlaylistId) return { type: 'playlist', playlistId: childPlaylistId, ...limits };
    if (layoutId) return { type: 'layout', layoutId, durationMs, ...limits };
    // A CHECK constraint makes sure that one of these is filled in.
    return { type: 'tag', tag: tag ?? '', durationMs: item.durationMs, ...limits };
  });
  const snapshot = {
    ...{ schemaVersion: 1, ...listsOf(entries) },
    ...(shuffle && { shuffle }),
    ...(transition !== 'none' && {
      transition: transition as NonNullable<PlaylistSnapshot['transition']>,
    }),
    ...(musicAppId !== null && { musicAppId }),
  } satisfies PlaylistSnapshot;
  return { snapshot, entries };
}

async function differsFromPublished(tx: Database, tenantId: string, id: string) {
  const { published } = await tx.playlist.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id } },
    select: { published: { select: { snapshot: true } } },
  });
  const { snapshot } = await takeSnapshot(tx, tenantId, id);
  return !isDeepStrictEqual(published?.snapshot, snapshot);
}

/**
 * A place for advertisements counts as nothing, because it can stay empty. Another playlist and a tag
 * do too, because what is in them can change.
 */
function playsMs(item: {
  durationMs: number | null;
  media: { durationMs: number | null } | null;
  appId: string | null;
  layoutId: string | null;
}) {
  if (item.layoutId !== null) return item.durationMs ?? DEFAULT_LAYOUT_MS;
  if (item.appId !== null) return item.durationMs ?? DEFAULT_APP_MS;
  if (!item.media) return 0;
  return item.durationMs ?? item.media.durationMs ?? DEFAULT_IMAGE_MS;
}

function toPlaylist(row: PlaylistRow): Playlist {
  return {
    id: row.id,
    name: row.name,
    ...toPublication(row),
    itemCount: row.items.length,
    totalMs: row.items.reduce((total, item) => total + playsMs(item), 0),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Also the answer for a playlist of another tenant, so ids cannot be probed. */
function notFound(): NotFoundException {
  return new NotFoundException('This playlist does not exist.');
}
