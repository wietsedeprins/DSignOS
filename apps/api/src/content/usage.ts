import {
  type AudioSnapshot,
  type ContentRef,
  type FontSnapshot,
  type MediaSnapshot,
  publishedCatalogSchema,
  type Usage,
  type When,
  whenSchema,
} from '@dsignos/contracts';
import { type Database, Prisma } from '@dsignos/database';
import { BadRequestException, ConflictException } from '@nestjs/common';

const NAME = { id: true, name: true } as const;

/** Where media, music or a font is used: in the house style, in a campaign, in an app, on a product, in a draft, in the version that screens show now, or on a held screen. */
export async function mediaUsage(db: Database, tenantId: string, id: string): Promise<Usage[]> {
  const published = { published: { mediaIds: { has: id } } };
  const playlists = await db.playlist.findMany({
    where: { tenantId, OR: [{ items: { some: { mediaId: id } } }, published] },
    select: NAME,
    orderBy: { name: 'asc' },
  });
  const inText = { zones: { some: { element: { path: ['font'], equals: id } } } };
  const layouts = await db.layout.findMany({
    where: { tenantId, OR: [{ zones: { some: { mediaId: id } } }, inText, published] },
    select: NAME,
    orderBy: { name: 'asc' },
  });
  const players = await db.player.findMany({
    where: { tenantId, hold: { mediaIds: { has: id } } },
    select: NAME,
    orderBy: { name: 'asc' },
  });
  const campaigns = await db.adCampaign.findMany({
    where: { tenantId, creatives: { some: { mediaId: id } } },
    select: NAME,
    orderBy: { name: 'asc' },
  });
  const brands = await db.brand.count({
    where: { tenantId, OR: [{ logoId: id }, { headingFont: id }, { bodyFont: id }] },
  });
  const apps = await db.app.findMany({
    where: {
      ...{ tenantId, type: { in: ['music', 'album'] } },
      OR: [
        { settings: { path: ['mediaIds'], array_contains: [id] } },
        { publishedSettings: { path: ['mediaIds'], array_contains: [id] } },
      ],
    },
    select: NAME,
    orderBy: { name: 'asc' },
  });
  const products = await db.product.findMany({
    where: { tenantId, photoId: id },
    select: NAME,
    orderBy: { name: 'asc' },
  });
  // Screens can still show a photo that the draft no longer has.
  const catalog = await db.publishedCatalog.findFirst({
    where: { tenantId, mediaIds: { has: id } },
    select: { content: true },
  });
  const onScreen = catalog
    ? publishedCatalogSchema
        .parse(catalog.content)
        .categories.flatMap((category) => category.products)
        .filter((it) => it.photo?.id === id && !products.some((draft) => draft.id === it.id))
        .map((it) => ({ id: it.id, name: it.name }))
    : [];
  return [
    ...(brands > 0 ? [{ type: 'brand' as const, id: tenantId, name: null }] : []),
    ...campaigns.map((row) => ({ type: 'campaign' as const, ...row })),
    ...apps.map((row) => ({ type: 'app' as const, ...row })),
    ...[...products, ...onScreen].map((row) => ({ type: 'product' as const, ...row })),
    ...playlists.map((row) => ({ type: 'playlist' as const, ...row })),
    ...layouts.map((row) => ({ type: 'layout' as const, ...row })),
    ...players.map((row) => ({ type: 'player' as const, ...row })),
  ];
}

/** Everything that would break without this playlist or layout. */
export async function contentUsage(
  db: Database,
  tenantId: string,
  content: ContentRef,
): Promise<Usage[]> {
  const { id } = content;
  const byTouch = content.type === 'layout' ? { actionLayoutId: id } : { actionPlaylistId: id };
  const layouts = await db.layout.findMany({
    where: {
      tenantId,
      // A layout that opens itself does not keep itself.
      id: { not: id },
      OR: [
        { zones: { some: { OR: [{ playlistId: id }, byTouch] } } },
        { published: { OR: [{ playlistIds: { has: id } }, { linkedIds: { has: id } }] } },
      ],
    },
    select: NAME,
    orderBy: { name: 'asc' },
  });
  const inside =
    content.type === 'layout'
      ? [{ items: { some: { layoutId: id } } }, { published: { layoutIds: { has: id } } }]
      : [{ items: { some: { childPlaylistId: id } } }, { published: { playlistIds: { has: id } } }];
  const playlists = await db.playlist.findMany({
    where: { tenantId, OR: inside },
    select: NAME,
    orderBy: { name: 'asc' },
  });
  const where = { tenantId, ...contentColumns(content) };
  const schedules = await db.schedule.findMany({ where, select: NAME, orderBy: { name: 'asc' } });
  const triggers = await db.trigger.findMany({ where, select: NAME, orderBy: { name: 'asc' } });
  const defaults = await db.defaultContent.findMany({
    where,
    select: {
      id: true,
      player: { select: { name: true } },
      screenGroup: { select: { name: true } },
    },
  });
  return [
    ...playlists.map((row) => ({ type: 'playlist' as const, ...row })),
    ...layouts.map((row) => ({ type: 'layout' as const, ...row })),
    ...schedules.map((row) => ({ type: 'schedule' as const, ...row })),
    ...triggers.map((row) => ({ type: 'trigger' as const, ...row })),
    ...defaults.map(({ id, player, screenGroup }) => ({
      type: 'default' as const,
      id,
      name: player?.name ?? screenGroup?.name ?? null,
    })),
  ];
}

/** The columns of a row that refers to a playlist or a layout. */
export function contentColumns({ type, id }: ContentRef) {
  return type === 'playlist'
    ? { playlistId: id, layoutId: null }
    : { playlistId: null, layoutId: id };
}

/**
 * Checks that media can be shown, and keeps it from being deleted until this transaction ends. The
 * foreign key is not enough, because deleting media only changes its status. A font or music cannot be
 * shown, so it only passes when somebody asks for it.
 */
export async function requireMedia(
  tx: Database,
  tenantId: string,
  ids: string[],
  kind: keyof typeof TYPE_PATTERNS = 'shown',
): Promise<void> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return;
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM media_assets
    WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${wanted}::uuid[]) AND status = 'ready'
      AND mime_type LIKE ANY(${TYPE_PATTERNS[kind]})
    ORDER BY id FOR SHARE`;
  if (rows.length < wanted.length) {
    throw new BadRequestException('Some of this media does not exist or is not ready.');
  }
}

const TYPE_PATTERNS = {
  shown: ['image/%', 'video/%'],
  image: ['image/%'],
  font: ['font/%'],
  audio: ['audio/%'],
  any: ['%'],
};

/** Checks that these exist, and keeps them from being deleted until this transaction ends. */
export async function requireContents(
  tx: Database,
  tenantId: string,
  type: ContentRef['type'],
  ids: string[],
): Promise<void> {
  const wanted = [...new Set(ids)];
  const rows =
    type === 'playlist'
      ? await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM playlists WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${wanted}::uuid[])
          ORDER BY id FOR SHARE`
      : await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM layouts WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${wanted}::uuid[])
          ORDER BY id FOR SHARE`;
  if (rows.length < wanted.length) {
    throw new BadRequestException(`Some of these ${type}s do not exist.`);
  }
}

/** Screens only show published versions, so only what has one can be planned. */
export async function requirePublished(
  tx: Database,
  tenantId: string,
  { type, id }: ContentRef,
): Promise<void> {
  // The lock makes somebody who is deleting it at this moment wait, and then see the new use.
  const [row] =
    type === 'playlist'
      ? await tx.$queryRaw<{ published: boolean }[]>`
          SELECT published_id IS NOT NULL AS published FROM playlists
          WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR KEY SHARE`
      : await tx.$queryRaw<{ published: boolean }[]>`
          SELECT published_id IS NOT NULL AS published FROM layouts
          WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR KEY SHARE`;
  if (!row) throw new BadRequestException(`This ${type} does not exist.`);
  if (!row.published) throw new ConflictException(`Publish this ${type} first.`);
}

export const SNAPSHOT_MEDIA = {
  id: true,
  mimeType: true,
  sha256: true,
  sizeBytes: true,
  width: true,
  height: true,
  durationMs: true,
} satisfies Prisma.MediaAssetSelect;

type SnapshotMedia = Prisma.MediaAssetGetPayload<{ select: typeof SNAPSHOT_MEDIA }>;

export const toMediaSnapshot = (media: SnapshotMedia): MediaSnapshot => ({
  ...toFile(media),
  mimeType: media.mimeType as MediaSnapshot['mimeType'],
});
export const toFontSnapshot = (media: SnapshotMedia): FontSnapshot => ({
  ...toFile(media),
  mimeType: media.mimeType as FontSnapshot['mimeType'],
});
export const toAudioSnapshot = (media: SnapshotMedia): AudioSnapshot => ({
  ...toFile(media),
  mimeType: media.mimeType as AudioSnapshot['mimeType'],
});

function toFile(media: SnapshotMedia) {
  const { id, sha256, sizeBytes, width, height } = media;
  // A CHECK constraint guarantees these for media that is ready.
  if (sha256 === null || width === null || height === null) throw new Error('Media is not ready');
  return {
    mediaId: id,
    sha256,
    sizeBytes: Number(sizeBytes),
    width,
    height,
  };
}

/** Media that a tag puts in a playlist now. */
export const taggedMedia = (tenantId: string, tag: string) =>
  ({
    ...{ tenantId, status: 'ready', archivedAt: null, tags: { has: tag } },
    OR: [{ mimeType: { startsWith: 'image/' } }, { mimeType: { startsWith: 'video/' } }],
  }) satisfies Prisma.MediaAssetWhereInput;

/** Days and hours in a JSON column. */
export const toWhen = (value: Prisma.JsonValue): When | null =>
  value === null ? null : whenSchema.parse(value);
export const whenColumn = (when: When | null) => when ?? Prisma.DbNull;

export const PUBLISHED = {
  published: { select: { version: true, createdAt: true } },
} as const;

export function toPublication(row: {
  hasChanges: boolean;
  published: { version: number; createdAt: Date } | null;
}) {
  const { hasChanges, published } = row;
  return {
    hasChanges,
    published: published && {
      version: published.version,
      publishedAt: published.createdAt.toISOString(),
    },
  };
}
