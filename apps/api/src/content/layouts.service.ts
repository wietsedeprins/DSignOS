import { isDeepStrictEqual } from 'node:util';
import {
  CANVAS,
  type CreateLayout,
  type Layout,
  type LayoutDetail,
  type LayoutSnapshot,
  type Orientation,
  type Page,
  type PageQuery,
  type SaveZone,
  type UpdateLayout,
  type Zone,
  type ZoneContent,
} from '@dsignos/contracts';
import type { Database, Prisma, PrismaClient } from '@dsignos/database';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { MEDIA_FILES, MediaService } from '../media/media.service.js';
import { toPage } from '../validation.js';
import { requireApps, toApp, WITH_FEED } from './apps.service.js';
import { lockNesting, requireSoundNesting } from './nesting.js';
import {
  contentUsage,
  PUBLISHED,
  requireContents,
  requireMedia,
  SNAPSHOT_MEDIA,
  toMediaSnapshot,
  toPublication,
} from './usage.js';

const BACK_TO_FRONT = { orderBy: { position: 'asc' } } as const;

const LAYOUT = {
  ...PUBLISHED,
  _count: { select: { zones: true } },
} satisfies Prisma.LayoutInclude;

const ZONE = {
  app: { include: WITH_FEED },
  media: { include: MEDIA_FILES },
  playlist: {
    select: {
      id: true,
      name: true,
      items: {
        where: { mediaId: { not: null } },
        include: { media: { include: MEDIA_FILES } },
        ...{ take: 1, ...BACK_TO_FRONT },
      },
    },
  },
} satisfies Prisma.LayoutZoneInclude;

type ZoneRow = Prisma.LayoutZoneGetPayload<{ include: typeof ZONE }>;

@Injectable()
export class LayoutsService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly media: MediaService,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string, { cursor, limit }: PageQuery): Promise<Page<Layout>> {
    const rows = await this.db.layout.findMany({
      where: { tenantId, ...(cursor === undefined ? {} : { id: { gt: cursor } }) },
      include: LAYOUT,
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    return toPage(rows, limit, (row) => row.id, toLayout);
  }

  async get(tenantId: string, id: string): Promise<LayoutDetail> {
    const row = await this.db.layout.findUnique({
      where: { tenantId_id: { tenantId, id } },
      include: { ...LAYOUT, zones: { include: ZONE, ...BACK_TO_FRONT } },
    });
    if (!row) throw notFound();
    const [zones, usedIn] = await Promise.all([
      Promise.all(row.zones.map((zone) => this.toZone(zone))),
      contentUsage(this.db, tenantId, { type: 'layout', id }),
    ]);
    return { ...toLayout(row), background: row.background, zones, usedIn };
  }

  async create(context: TenantContext, input: CreateLayout): Promise<Layout> {
    const { tenantId } = context;
    return this.db.$transaction(async (tx) => {
      const row = await tx.layout.create({ data: { ...input, tenantId }, include: LAYOUT });
      await this.audit.record(tx, context, {
        action: 'layout.created',
        resourceType: 'layout',
        resourceId: row.id,
      });
      return toLayout(row);
    });
  }

  /** Changes only the draft. Screens keep showing the published version. */
  async update(
    context: TenantContext,
    id: string,
    { zones, ...changes }: UpdateLayout,
  ): Promise<LayoutDetail> {
    const { tenantId } = context;
    const key = { tenantId_id: { tenantId, id } };
    const nests = zones?.some(({ content }) => content?.type === 'playlist') ?? false;
    await this.db.$transaction(async (tx) => {
      if (nests) await lockNesting(tx, tenantId);
      if (!(await lockLayout(tx, tenantId, id))) throw notFound();
      const { orientation } = await tx.layout.update({ where: key, data: changes });
      if (zones) await replaceZones(tx, tenantId, id, orientation as Orientation, zones);
      if (nests) await requireSoundNesting(tx, tenantId);
      if (zones || changes.background !== undefined) {
        const hasChanges = await differsFromPublished(tx, tenantId, id);
        await tx.layout.update({ where: key, data: { hasChanges } });
      }
      await this.audit.record(tx, context, {
        action: 'layout.updated',
        resourceType: 'layout',
        resourceId: id,
        metadata: { fields: Object.keys({ ...changes, ...(zones && { zones }) }) },
      });
    });
    return this.get(tenantId, id);
  }

  /** Adds an immutable version, which screens then show. Without changes this does nothing. */
  async publish(context: TenantContext, id: string): Promise<LayoutDetail> {
    const { tenantId, userId } = context;
    const key = { tenantId_id: { tenantId, id } };
    await this.db.$transaction(async (tx) => {
      if (!(await lockLayout(tx, tenantId, id))) throw notFound();
      const { hasChanges, published, zones } = await tx.layout.findUniqueOrThrow({
        where: key,
        select: {
          hasChanges: true,
          ...PUBLISHED,
          zones: { select: { playlist: { select: { publishedId: true } } } },
        },
      });
      if (published && !hasChanges) return;
      const snapshot = await takeSnapshot(tx, tenantId, id);
      if (snapshot === null || snapshot.zones.length + (snapshot.appZones?.length ?? 0) === 0) {
        throw new ConflictException('Every zone needs content before publishing.');
      }
      if (zones.some(({ playlist }) => playlist?.publishedId === null)) {
        throw new ConflictException('Publish the playlists in this layout first.');
      }
      const contents = snapshot.zones.map(({ content }) => content);
      const version = (published?.version ?? 0) + 1;
      const { id: publishedId } = await tx.layoutVersion.create({
        data: {
          ...{ tenantId, layoutId: id, version, snapshot, publishedById: userId },
          mediaIds: unique(contents.map((it) => (it.type === 'media' ? it.media.mediaId : null))),
          playlistIds: unique(
            contents.map((it) => (it.type === 'playlist' ? it.playlistId : null)),
          ),
          appIds: unique((snapshot.appZones ?? []).map(({ appId }) => appId)),
        },
      });
      await tx.layout.update({ where: key, data: { publishedId, hasChanges: false } });
      await this.audit.record(tx, context, {
        action: 'layout.published',
        resourceType: 'layout',
        resourceId: id,
        metadata: { version },
      });
    });
    return this.get(tenantId, id);
  }

  async remove(context: TenantContext, id: string): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      if (!(await lockLayout(tx, tenantId, id))) throw notFound();
      if ((await contentUsage(tx, tenantId, { type: 'layout', id })).length > 0) {
        throw new ConflictException('This layout is still in use.');
      }
      await tx.layout.delete({ where: { tenantId_id: { tenantId, id } } });
      await this.audit.record(tx, context, {
        action: 'layout.deleted',
        resourceType: 'layout',
        resourceId: id,
      });
    });
  }

  private async toZone(row: ZoneRow): Promise<Zone> {
    return { ...placeOf(row), content: await this.toContent(row) };
  }

  private async toContent({ media, playlist, app }: ZoneRow): Promise<ZoneContent | null> {
    if (media) return { type: 'media', media: await this.media.toMedia(media) };
    if (playlist) {
      const [first] = playlist.items;
      const cover = first?.media ? await this.media.toMedia(first.media) : null;
      return { type: 'playlist', id: playlist.id, name: playlist.name, cover };
    }
    return app && { type: 'app', app: toApp(app) };
  }
}

async function lockLayout(tx: Database, tenantId: string, id: string): Promise<boolean> {
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM layouts WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
  return rows.length > 0;
}

async function replaceZones(
  tx: Database,
  tenantId: string,
  layoutId: string,
  orientation: Orientation,
  zones: SaveZone[],
): Promise<void> {
  const canvas = CANVAS[orientation];
  if (zones.some((it) => it.x + it.width > canvas.width || it.y + it.height > canvas.height)) {
    throw new BadRequestException('A zone lies partly outside the canvas.');
  }
  const idsOf = (type: 'media' | 'playlist' | 'app') =>
    unique(zones.map(({ content }) => (content?.type === type ? content.id : null)));
  await requireMedia(tx, tenantId, idsOf('media'));
  await requireApps(tx, tenantId, idsOf('app'));
  await requireContents(tx, tenantId, 'playlist', idsOf('playlist'));
  await tx.layoutZone.deleteMany({ where: { tenantId, layoutId } });
  await tx.layoutZone.createMany({
    data: zones.map(({ content, ...place }, position) => ({
      ...{ ...place, tenantId, layoutId, position },
      mediaId: content?.type === 'media' ? content.id : null,
      playlistId: content?.type === 'playlist' ? content.id : null,
      appId: content?.type === 'app' ? content.id : null,
    })),
  });
}

/** Null while some zone has no content. */
async function takeSnapshot(tx: Database, tenantId: string, id: string) {
  const { orientation, background, zones } = await tx.layout.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id } },
    include: { zones: { include: { media: { select: SNAPSHOT_MEDIA } }, ...BACK_TO_FRONT } },
  });
  const snapshots: LayoutSnapshot['zones'] = [];
  const appZones: NonNullable<LayoutSnapshot['appZones']> = [];
  for (const [at, { media, playlistId, appId, ...zone }] of zones.entries()) {
    const place = placeOf(zone);
    if (media) {
      snapshots.push({ ...place, content: { type: 'media', media: toMediaSnapshot(media) } });
    } else if (playlistId) {
      snapshots.push({ ...place, content: { type: 'playlist', playlistId } });
    } else if (appId) {
      appZones.push({ ...place, at, appId });
    } else return null;
  }
  return {
    schemaVersion: 1,
    ...CANVAS[orientation as Orientation],
    background,
    zones: snapshots,
    ...(appZones.length > 0 && { appZones }),
  } satisfies LayoutSnapshot;
}

async function differsFromPublished(tx: Database, tenantId: string, id: string) {
  const { published } = await tx.layout.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id } },
    select: { published: { select: { snapshot: true } } },
  });
  return !isDeepStrictEqual(published?.snapshot, await takeSnapshot(tx, tenantId, id));
}

function placeOf(zone: Omit<Zone, 'content' | 'fit'> & { fit: string }) {
  const { name, x, y, width, height, fit } = zone;
  return { name, x, y, width, height, fit: fit as Zone['fit'] };
}

function unique(ids: (string | null)[]): string[] {
  return [...new Set(ids.filter((id) => id !== null))];
}

function toLayout(row: Prisma.LayoutGetPayload<{ include: typeof LAYOUT }>): Layout {
  return {
    id: row.id,
    name: row.name,
    orientation: row.orientation as Orientation,
    ...toPublication(row),
    zoneCount: row._count.zones,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Also the answer for a layout of another tenant, so ids cannot be probed. */
function notFound(): NotFoundException {
  return new NotFoundException('This layout does not exist.');
}
