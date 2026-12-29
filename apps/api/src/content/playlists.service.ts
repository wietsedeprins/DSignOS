import { isDeepStrictEqual } from 'node:util';
import {
  type CreatePlaylist,
  DEFAULT_APP_MS,
  DEFAULT_IMAGE_MS,
  type Page,
  type PageQuery,
  type Playlist,
  type PlaylistDetail,
  type PlaylistSnapshot,
  type SavePlaylistItem,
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
import { toPage } from '../validation.js';
import { requireApps, toApp, WITH_FEED } from './apps.service.js';
import {
  contentUsage,
  PUBLISHED,
  requireMedia,
  SNAPSHOT_MEDIA,
  toMediaSnapshot,
  toPublication,
} from './usage.js';

const IN_ORDER = { orderBy: { position: 'asc' } } as const;

const PLAYLIST = {
  ...PUBLISHED,
  items: { select: { durationMs: true, appId: true, media: { select: { durationMs: true } } } },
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
          durationMs: item.durationMs,
          playsMs: playsMs(item),
        })),
      ),
      contentUsage(this.db, tenantId, { type: 'playlist', id }),
    ]);
    return { ...toPlaylist(row), items, usedIn };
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
    await this.db.$transaction(async (tx) => {
      if (!(await lockPlaylist(tx, tenantId, id))) throw notFound();
      if (items) await replaceItems(tx, tenantId, id, items);
      const hasChanges = items && (await differsFromPublished(tx, tenantId, id));
      await tx.playlist.update({
        where: { tenantId_id: { tenantId, id } },
        data: { ...changes, ...(hasChanges !== undefined && { hasChanges }) },
      });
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
      const snapshot = await takeSnapshot(tx, tenantId, id);
      if (snapshot.items.length === 0 && !snapshot.apps) {
        throw new ConflictException('A playlist needs at least one image, video or app.');
      }
      const version = (published?.version ?? 0) + 1;
      const { id: publishedId } = await tx.playlistVersion.create({
        data: {
          ...{ tenantId, playlistId: id, version, snapshot, publishedById: userId },
          mediaIds: [...new Set(snapshot.items.map(({ mediaId }) => mediaId))],
          placementIds: [...new Set(snapshot.adSlots?.map(({ placementId }) => placementId))],
          appIds: [...new Set(snapshot.apps?.map(({ appId }) => appId))],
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
    data: items.map((item, position) => ({ ...item, tenantId, playlistId, position })),
  });
}

async function takeSnapshot(tx: Database, tenantId: string, id: string) {
  const items = await tx.playlistItem.findMany({
    where: { tenantId, playlistId: id },
    select: { durationMs: true, placementId: true, appId: true, media: { select: SNAPSHOT_MEDIA } },
    ...IN_ORDER,
  });
  const shown: PlaylistSnapshot['items'] = [];
  const adSlots: NonNullable<PlaylistSnapshot['adSlots']> = [];
  const apps: NonNullable<PlaylistSnapshot['apps']> = [];
  items.forEach((item, at) => {
    const { media, placementId, appId } = item;
    if (media) shown.push({ ...toMediaSnapshot(media), durationMs: playsMs(item) });
    else if (placementId) adSlots.push({ before: shown.length, placementId });
    else if (appId) apps.push({ at, appId, durationMs: playsMs(item) });
  });
  return {
    ...{ schemaVersion: 1, items: shown },
    ...(adSlots.length > 0 && { adSlots }),
    ...(apps.length > 0 && { apps }),
  } satisfies PlaylistSnapshot;
}

async function differsFromPublished(tx: Database, tenantId: string, id: string) {
  const { published } = await tx.playlist.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id } },
    select: { published: { select: { snapshot: true } } },
  });
  return !isDeepStrictEqual(published?.snapshot, await takeSnapshot(tx, tenantId, id));
}

/** A place for advertisements counts as nothing, because it can stay empty. */
function playsMs(item: {
  durationMs: number | null;
  media: { durationMs: number | null } | null;
  appId: string | null;
}) {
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
