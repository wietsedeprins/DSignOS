import { isDeepStrictEqual } from 'node:util';
import {
  type ContentRef,
  type CopyLayout,
  type CreateLayout,
  createLayoutSchema,
  DEFAULT_IDLE_SECONDS,
  elementSchema,
  isBuiltInFont,
  isElement,
  type Layout,
  type LayoutDetail,
  type LayoutEntry,
  type LayoutSnapshot,
  type Lock,
  type Page,
  type PageQuery,
  type SaveZone,
  type UpdateLayout,
  linksIn,
  type Zone,
  type ZoneAction,
  type ZoneContent,
  zoneListsOf,
  featuresOfZones,
} from '@dsignos/contracts';
import { type Database, Prisma, type PrismaClient } from '@dsignos/database';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { MEDIA_FILES, MediaService } from '../media/media.service.js';
import { requireFeatures } from '../plan/features.js';
import { toPage } from '../validation.js';
import { requireApps, requirePublishedApps, toApp, WITH_FEED } from './apps.service.js';
import { respectsLocks } from './locks.js';
import { lockNesting, requireSoundNesting } from './nesting.js';
import {
  contentUsage,
  PUBLISHED,
  requireContents,
  requireMedia,
  SNAPSHOT_MEDIA,
  toFontSnapshot,
  toMediaSnapshot,
  toPublication,
} from './usage.js';

const BACK_TO_FRONT = { orderBy: { position: 'asc' } } as const;

const LAYOUT = {
  ...PUBLISHED,
  _count: { select: { zones: true } },
} satisfies Prisma.LayoutInclude;

const LINKED = { select: { id: true, name: true, publishedId: true } } as const;

const ZONE = {
  ...{ actionPlaylist: LINKED, actionLayout: LINKED },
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
    const { background, musicAppId, idleSeconds } = row;
    return { ...toLayout(row), background, zones, musicAppId, idleSeconds, usedIn };
  }

  async create(context: TenantContext, input: CreateLayout): Promise<Layout> {
    const { tenantId } = context;
    const { zones, ...data } = createLayoutSchema.parse(input);
    if (zones.some(({ lock }) => lock !== 'none')) requireDesigner(context);
    const nests = zones.some(({ content }) => content?.type === 'playlist');
    return this.db.$transaction(async (tx) => {
      if (nests || hasLinks(zones)) await lockNesting(tx, tenantId);
      const { id } = await tx.layout.create({ data: { ...data, tenantId } });
      await replaceZones(tx, tenantId, { ...data, id }, zones);
      if (nests) await requireSoundNesting(tx, tenantId);
      const row = await tx.layout.findUniqueOrThrow({
        where: { tenantId_id: { tenantId, id } },
        include: LAYOUT,
      });
      await this.audit.record(tx, context, {
        action: 'layout.created',
        resourceType: 'layout',
        resourceId: row.id,
      });
      return toLayout(row);
    });
  }

  /** The draft of another layout, or of a template, with its locks. */
  async copy(
    context: TenantContext,
    id: string,
    { name, isTemplate = false }: CopyLayout,
  ): Promise<Layout> {
    const { tenantId } = context;
    if (isTemplate) requireDesigner(context);
    return this.db.$transaction(async (tx) => {
      if (!(await lockLayout(tx, tenantId, id))) throw notFound();
      const { zones, ...original } = await tx.layout.findUniqueOrThrow({
        where: { tenantId_id: { tenantId, id } },
        include: { zones: true },
      });
      if (zones.some(({ action }) => action !== null)) {
        await requireFeatures(tx, tenantId, ['interactive']);
      }
      const { width, height, background, musicAppId, idleSeconds } = original;
      const { id: copyId } = await tx.layout.create({
        data: {
          ...{ tenantId, name, isTemplate, width, height },
          ...{ background, musicAppId, idleSeconds },
        },
      });
      await tx.layoutZone.createMany({
        data: zones.map(({ id: _, element, ...zone }) => ({
          ...{ ...zone, layoutId: copyId },
          element: element ?? Prisma.DbNull,
        })),
      });
      const row = await tx.layout.findUniqueOrThrow({
        where: { tenantId_id: { tenantId, id: copyId } },
        include: LAYOUT,
      });
      await this.audit.record(tx, context, {
        action: 'layout.copied',
        resourceType: 'layout',
        resourceId: row.id,
        metadata: { from: id, isTemplate },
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
      // Two layouts can open each other, and then their changes would wait for each other forever.
      if (nests || hasLinks(zones ?? [])) await lockNesting(tx, tenantId);
      if (!(await lockLayout(tx, tenantId, id))) throw notFound();
      if (!isDesigner(context)) await requireUnlocked(tx, tenantId, id, { zones, ...changes });
      if (changes.musicAppId) await requireApps(tx, tenantId, [changes.musicAppId], 'music');
      const layout = await tx.layout.update({ where: key, data: changes });
      if (zones) await replaceZones(tx, tenantId, layout, zones);
      if (nests) await requireSoundNesting(tx, tenantId);
      const { name: _, ...onScreen } = changes;
      if (zones || Object.values(onScreen).some((value) => value !== undefined)) {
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
      const { hasChanges, isTemplate, published, zones } = await tx.layout.findUniqueOrThrow({
        where: key,
        select: {
          ...{ hasChanges: true, isTemplate: true },
          ...PUBLISHED,
          zones: { select: { playlist: { select: { publishedId: true } } } },
        },
      });
      if (isTemplate) throw new ConflictException('Make a layout from this template first.');
      if (published && !hasChanges) return;
      const snapshot = zones.length > 0 ? await takeSnapshot(tx, tenantId, id) : null;
      if (snapshot === null) {
        throw new ConflictException('Every zone needs content before publishing.');
      }
      if (zones.some(({ playlist }) => playlist?.publishedId === null)) {
        throw new ConflictException('Publish the playlists in this layout first.');
      }
      const contents = snapshot.zones.map(({ content }) => content);
      const appIds = unique([
        ...(snapshot.appZones ?? []).map(({ appId }) => appId),
        snapshot.musicAppId ?? null,
      ]);
      await requirePublishedApps(tx, tenantId, appIds);
      const version = (published?.version ?? 0) + 1;
      const { id: publishedId } = await tx.layoutVersion.create({
        data: {
          ...{ tenantId, layoutId: id, version, snapshot, publishedById: userId },
          mediaIds: unique([
            ...contents.map((it) => (it.type === 'media' ? it.media.mediaId : null)),
            ...(snapshot.fonts ?? []).map(({ mediaId }) => mediaId),
          ]),
          playlistIds: unique(
            contents.map((it) => (it.type === 'playlist' ? it.playlistId : null)),
          ),
          appIds,
          linkedIds: unique(linksIn(snapshot).map((it) => it.id)),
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
      const { isTemplate } = await tx.layout.findUniqueOrThrow({
        where: { tenantId_id: { tenantId, id } },
        select: { isTemplate: true },
      });
      if (isTemplate) requireDesigner(context);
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
    const action = actionOf(row);
    const target = row.actionPlaylist ?? row.actionLayout;
    return {
      ...{ ...placeOf(row), lock: row.lock as Lock },
      action:
        action?.type === 'show' && target
          ? {
              type: 'show',
              content: {
                ...{ type: action.content.type, id: target.id, name: target.name },
                isPublished: target.publishedId !== null,
              },
            }
          : action?.type === 'show'
            ? null
            : action,
      content: await this.toContent(row),
    };
  }

  private async toContent(row: ZoneRow): Promise<ZoneContent | null> {
    const { media, playlist, app, element } = row;
    if (element) return elementSchema.parse(element);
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

const linkedBy = (zones: SaveZone[], type: ContentRef['type']): string[] =>
  unique(
    zones.map(({ action }) =>
      action?.type === 'show' && action.content.type === type ? action.content.id : null,
    ),
  );
const hasLinks = (zones: SaveZone[]) => zones.some(({ action }) => action?.type === 'show');

const isDesigner = ({ permissions }: TenantContext) => permissions.includes('design:manage');

function requireDesigner(context: TenantContext): void {
  if (!isDesigner(context)) {
    throw new ForbiddenException('Your role does not allow templates and locks.');
  }
}

/** For somebody who does not manage the design. */
async function requireUnlocked(
  tx: Database,
  tenantId: string,
  id: string,
  { zones, background }: UpdateLayout,
): Promise<void> {
  const before = await tx.layout.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id } },
    include: { zones: BACK_TO_FRONT },
  });
  const current = before.zones.map(toSaveZone);
  const hasLocks = current.some(({ lock }) => lock !== 'none');
  const repaints = background !== undefined && background !== before.background;
  if (before.isTemplate || (zones && !respectsLocks(current, zones)) || (hasLocks && repaints)) {
    throw new ForbiddenException('Part of this layout is locked.');
  }
}

async function replaceZones(
  tx: Database,
  tenantId: string,
  { id: layoutId, width, height }: { id: string; width: number; height: number },
  zones: SaveZone[],
): Promise<void> {
  await requireFeatures(tx, tenantId, featuresOfZones(zones));
  if (zones.some((it) => it.x + it.width > width || it.y + it.height > height)) {
    throw new BadRequestException('A zone lies partly outside the canvas.');
  }
  const idsOf = (type: 'media' | 'playlist' | 'app') =>
    unique(zones.map(({ content }) => (content?.type === type ? content.id : null)));
  await requireMedia(tx, tenantId, idsOf('media'));
  await requireMedia(tx, tenantId, fontsIn(zones), 'font');
  await requireApps(tx, tenantId, idsOf('app'));
  await requireContents(tx, tenantId, 'playlist', [
    ...idsOf('playlist'),
    ...linkedBy(zones, 'playlist'),
  ]);
  await requireContents(tx, tenantId, 'layout', linkedBy(zones, 'layout'));
  await tx.layoutZone.deleteMany({ where: { tenantId, layoutId } });
  await tx.layoutZone.createMany({
    data: zones.map(({ content, action, ...place }, position) => ({
      ...{ ...place, tenantId, layoutId, position },
      mediaId: content?.type === 'media' ? content.id : null,
      playlistId: content?.type === 'playlist' ? content.id : null,
      appId: content?.type === 'app' ? content.id : null,
      element: isElement(content) ? content : Prisma.DbNull,
      ...actionColumns(action),
    })),
  });
}

/** The ids of the uploaded fonts. */
const fontsIn = (zones: Pick<SaveZone, 'content'>[]): string[] =>
  unique(
    zones.map(({ content }) =>
      content?.type === 'text' && !isBuiltInFont(content.font) ? content.font : null,
    ),
  );

function toSaveZone(row: Prisma.LayoutZoneGetPayload<object>): SaveZone {
  const { mediaId, playlistId, appId, element } = row;
  const place = { ...placeOf(row), lock: row.lock as Lock, action: actionOf(row) };
  if (element) return { ...place, content: elementSchema.parse(element) };
  if (mediaId) return { ...place, content: { type: 'media', id: mediaId } };
  if (playlistId) return { ...place, content: { type: 'playlist', id: playlistId } };
  return { ...place, content: appId === null ? null : { type: 'app', id: appId } };
}

/** Null while some zone has no content. */
async function takeSnapshot(
  tx: Database,
  tenantId: string,
  id: string,
): Promise<LayoutSnapshot | null> {
  const { width, height, background, musicAppId, idleSeconds, zones } =
    await tx.layout.findUniqueOrThrow({
      where: { tenantId_id: { tenantId, id } },
      include: { zones: { include: { media: { select: SNAPSHOT_MEDIA } }, ...BACK_TO_FRONT } },
    });
  const entries: LayoutEntry[] = [];
  for (const { media, ...zone } of zones) {
    const { content, action } = toSaveZone(zone);
    const { fit, ...where } = placeOf(zone);
    const place = { ...where, ...(action && { action }) };
    if (content === null) return null;
    if (isElement(content)) entries.push({ ...place, type: 'element', element: content });
    else if (content.type === 'playlist') {
      entries.push({ ...place, fit, type: 'playlist', playlistId: content.id });
    } else if (content.type === 'app') {
      entries.push({ ...place, fit, type: 'app', appId: content.id });
    } else if (media) {
      entries.push({ ...place, fit, type: 'media', media: toMediaSnapshot(media), when: [] });
    }
  }
  const fonts = await tx.mediaAsset.findMany({
    where: { tenantId, id: { in: fontsIn(zones.map(toSaveZone)) } },
    select: SNAPSHOT_MEDIA,
    orderBy: { id: 'asc' },
  });
  return {
    ...{ schemaVersion: 1, width, height, background },
    ...zoneListsOf(entries),
    ...(fonts.length > 0 && { fonts: fonts.map(toFontSnapshot) }),
    ...(musicAppId !== null && { musicAppId }),
    // Left out when it is the usual time, so that what was published before did not change.
    ...(idleSeconds !== DEFAULT_IDLE_SECONDS && { idleSeconds }),
  };
}

async function differsFromPublished(tx: Database, tenantId: string, id: string) {
  const { published } = await tx.layout.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id } },
    select: { published: { select: { snapshot: true } } },
  });
  return !isDeepStrictEqual(published?.snapshot, await takeSnapshot(tx, tenantId, id));
}

type ActionColumns = Pick<
  Prisma.LayoutZoneGetPayload<object>,
  'action' | 'actionPlaylistId' | 'actionLayoutId'
>;

function actionColumns(action: ZoneAction | null): ActionColumns {
  const id = (type: ContentRef['type']) =>
    action?.type === 'show' && action.content.type === type ? action.content.id : null;
  return {
    action: action?.type ?? null,
    actionPlaylistId: id('playlist'),
    actionLayoutId: id('layout'),
  };
}

function actionOf(row: ActionColumns): ZoneAction | null {
  const { action, actionPlaylistId, actionLayoutId } = row;
  if (actionPlaylistId)
    return { type: 'show', content: { type: 'playlist', id: actionPlaylistId } };
  if (actionLayoutId) return { type: 'show', content: { type: 'layout', id: actionLayoutId } };
  // A CHECK constraint allows only these two without content.
  return action === null ? null : { type: action as 'back' | 'home' };
}

function placeOf(zone: Omit<Zone, 'content' | 'fit' | 'lock' | 'action'> & { fit: string }) {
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
    width: row.width,
    height: row.height,
    isTemplate: row.isTemplate,
    ...toPublication(row),
    zoneCount: row._count.zones,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Also the answer for a layout of another tenant, so ids cannot be probed. */
function notFound(): NotFoundException {
  return new NotFoundException('This layout does not exist.');
}
