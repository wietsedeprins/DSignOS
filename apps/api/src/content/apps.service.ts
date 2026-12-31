import { isDeepStrictEqual } from 'node:util';
import {
  type AgendaSource,
  type App,
  type AppDetail,
  appFeedSchema,
  type AppFeed,
  APPS_NOT_PUBLISHED,
  CHECKED_TYPES,
  featureOfApp,
  type AppType,
  MAX_APPS,
  type Page,
  type PageQuery,
  type SaveApp,
  screenAppSchema,
  type Usage,
  type WeatherSource,
} from '@dsignos/contracts';
import { type Database, Prisma, type PrismaClient } from '@dsignos/database';
import { CodedException } from '@dsignos/server-kit';
import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { requireCategories, requirePublishedCategories } from '../catalog/catalog-rows.js';
import { DATABASE } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { requireFeatures } from '../plan/features.js';
import { toPage } from '../validation.js';
import { requireMedia } from './usage.js';

export const WITH_FEED = { feeds: true } as const;
type StoredApp = Prisma.AppGetPayload<object>;
type AppRow = Prisma.AppGetPayload<{ include: typeof WITH_FEED }>;
type Source = WeatherSource | AgendaSource;

/** Clocks, tickers, the weather and so on. Like a playlist, an app has a draft and what screens show. */
@Injectable()
export class AppsService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string, { cursor, limit }: PageQuery): Promise<Page<App>> {
    const rows = await this.db.app.findMany({
      where: { tenantId, ...(cursor === undefined ? {} : { id: { gt: cursor } }) },
      include: WITH_FEED,
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    return toPage(rows, limit, (row) => row.id, toApp);
  }

  async get({ tenantId, permissions }: TenantContext, id: string): Promise<AppDetail> {
    const row = await this.db.app.findUnique({
      where: { tenantId_id: { tenantId, id } },
      include: WITH_FEED,
    });
    if (!row) throw notFound();
    const source = row.source as Source | null;
    return {
      ...toApp(row),
      source: source && (permissions.includes('content:manage') ? source : withoutSecret(source)),
      usedIn: await appUsage(this.db, tenantId, id),
    };
  }

  async create(context: TenantContext, input: SaveApp): Promise<AppDetail> {
    const { tenantId } = context;
    const id = await this.db.$transaction(async (tx) => {
      // The lock makes two people who add the last one at the same time wait for each other.
      await tx.$queryRaw`SELECT 1 FROM tenants WHERE id = ${tenantId}::uuid FOR UPDATE`;
      if ((await tx.app.count({ where: { tenantId } })) >= MAX_APPS) {
        throw new ConflictException(`There can be at most ${MAX_APPS} apps.`);
      }
      const { name, type, settings } = input;
      const source = sourceOf(input);
      await requireContents(tx, tenantId, input);
      const { id } = await tx.app.create({
        data: {
          ...{ tenantId, name, type, settings },
          ...(source && { source }),
          ...(addressOf(input) !== null && { feeds: { create: { stage: 'draft' } } }),
        },
      });
      await this.audit.record(tx, context, {
        action: 'app.created',
        resourceType: 'app',
        resourceId: id,
        metadata: { type },
      });
      return id;
    });
    return this.get(context, id);
  }

  /** Changes only the draft. Screens keep showing what was published. */
  async update(context: TenantContext, id: string, input: SaveApp): Promise<AppDetail> {
    const { tenantId } = context;
    const key = { tenantId_id: { tenantId, id } };
    await this.db.$transaction(async (tx) => {
      if (!(await lockApp(tx, tenantId, id))) throw notFound();
      const before = await tx.app.findUniqueOrThrow({ where: key });
      const { name, type, settings } = input;
      if (before.type !== type) throw new BadRequestException('The type of an app cannot change.');
      const source = sourceOf(input);
      await requireContents(tx, tenantId, input);
      const after = await tx.app.update({
        where: key,
        data: { name, settings, ...(source && { source }) },
      });
      await tx.app.update({ where: key, data: { hasChanges: differsFromPublished(after) } });
      const address = addressOf(input);
      const isNewSource = address !== null && !isDeepStrictEqual(addressOf(before), address);
      if (isNewSource) {
        await this.setDraftFeed(tx, before, address);
      }
      await this.audit.record(tx, context, {
        action: 'app.updated',
        resourceType: 'app',
        resourceId: id,
        // Without the values: a calendar address or a wifi password must not end up in the log.
        metadata: { type, sourceChanged: isNewSource },
      });
    });
    return this.get(context, id);
  }

  /** Screens that show the app get what is saved now. Without changes this does nothing. */
  async publish(context: TenantContext, id: string): Promise<AppDetail> {
    const { tenantId } = context;
    const key = { tenantId_id: { tenantId, id } };
    await this.db.$transaction(async (tx) => {
      if (!(await lockApp(tx, tenantId, id))) throw notFound();
      const app = await tx.app.findUniqueOrThrow({ where: key });
      if (!app.hasChanges) return;
      if (app.type === 'menu' || app.type === 'catalog') {
        const { categoryIds } = app.settings as { categoryIds: string[] };
        await requirePublishedCategories(tx, tenantId, categoryIds);
      }
      const version = (app.publishedVersion ?? 0) + 1;
      await tx.app.update({
        where: key,
        data: {
          publishedSettings: app.settings ?? Prisma.DbNull,
          publishedSource: app.source ?? Prisma.DbNull,
          ...{ publishedVersion: version, publishedAt: new Date(), hasChanges: false },
        },
      });
      const where = { tenantId, appId: id };
      if ((await tx.appFeed.count({ where: { ...where, stage: 'draft' } })) > 0) {
        await tx.appFeed.deleteMany({ where: { ...where, stage: 'published' } });
        // Screens get what was already fetched. A fetch that is still running comes too late, so the
        // worker looks again.
        await tx.appFeed.updateMany({
          where: { ...where, stage: 'draft' },
          data: { stage: 'published', revision: { increment: 1 }, nextFetchAt: new Date() },
        });
      }
      await this.audit.record(tx, context, {
        action: 'app.published',
        resourceType: 'app',
        resourceId: id,
        metadata: { version },
      });
    });
    return this.get(context, id);
  }

  /** After the draft got another address. Screens keep the data of the published one. */
  private async setDraftFeed(tx: Database, app: StoredApp, address: unknown): Promise<void> {
    const { tenantId, id: appId, type } = app;
    const isPublished =
      app.publishedSettings !== null &&
      isDeepStrictEqual(
        addressOf({ type, source: app.publishedSource, settings: app.publishedSettings }),
        address,
      );
    if (isPublished) {
      await tx.appFeed.deleteMany({ where: { tenantId, appId, stage: 'draft' } });
      return;
    }
    // What was fetched belongs to another place or calendar.
    await tx.appFeed.upsert({
      where: { tenantId_appId_stage: { tenantId, appId, stage: 'draft' } },
      create: { tenantId, appId, stage: 'draft' },
      update: {
        ...{ revision: { increment: 1 }, data: Prisma.DbNull, fetchedAt: null },
        ...{ nextFetchAt: new Date(), failures: 0, problem: null },
      },
    });
  }

  async remove(context: TenantContext, id: string): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      if (!(await lockApp(tx, tenantId, id))) throw notFound();
      if ((await appUsage(tx, tenantId, id)).length > 0) {
        throw new ConflictException('This app is still in use.');
      }
      await tx.app.delete({ where: { tenantId_id: { tenantId, id } } });
      await this.audit.record(tx, context, {
        action: 'app.deleted',
        resourceType: 'app',
        resourceId: id,
      });
    });
  }
}

/** The draft, with the data that belongs to it. */
export function toApp(row: AppRow): App {
  const { id, name, type, settings, feeds, updatedAt } = row;
  const { publishedVersion: version, publishedAt, hasChanges } = row;
  const feed = feeds.find(({ stage }) => stage === 'draft') ?? feeds[0];
  return {
    ...{ id, name, app: screenAppSchema.parse({ type: type as AppType, settings }) },
    feed: feed ? toFeed(feed) : null,
    hasChanges,
    // A CHECK constraint fills in both or none.
    published:
      version !== null && publishedAt ? { version, publishedAt: publishedAt.toISOString() } : null,
    updatedAt: updatedAt.toISOString(),
  };
}

function toFeed({ data, fetchedAt, problem }: AppRow['feeds'][number]): AppFeed {
  return appFeedSchema.parse({ data, problem, fetchedAt: fetchedAt?.toISOString() ?? null });
}

const differsFromPublished = (app: StoredApp): boolean =>
  !isDeepStrictEqual([app.settings, app.source], [app.publishedSettings, app.publishedSource]);

const sourceOf = (input: SaveApp): Source | null => ('source' in input ? input.source : null);

/** What the worker looks at: where the data comes from, or what a player opens itself. */
function addressOf({
  type,
  source,
  settings,
}: {
  type: string;
  source?: unknown;
  settings: unknown;
}) {
  if (source) return source;
  if (!CHECKED_TYPES.includes(type as AppType)) return null;
  return (settings as { url: string }).url;
}

/** Some types need a certain plan. A menu or catalogue names categories, and music or an album names files. These must belong to this customer. */
async function requireContents(tx: Database, tenantId: string, input: SaveApp): Promise<void> {
  const feature = featureOfApp(input.type);
  if (feature) await requireFeatures(tx, tenantId, [feature]);
  if (input.type === 'menu' || input.type === 'catalog') {
    await requireCategories(tx, tenantId, input.settings.categoryIds);
  }
  if (input.type === 'album') await requireMedia(tx, tenantId, input.settings.mediaIds, 'image');
  if (input.type === 'music') await requireMedia(tx, tenantId, input.settings.mediaIds, 'audio');
}

/** Whoever has the address of a private calendar can read all of it. */
const withoutSecret = (source: Source): Source =>
  'url' in source ? { url: `${new URL(source.url).origin}/…` } : source;

async function lockApp(tx: Database, tenantId: string, id: string): Promise<boolean> {
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM apps WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid FOR UPDATE`;
  return rows.length > 0;
}

const MUSIC_TYPES: AppType[] = ['radio', 'music'];

/**
 * Checks that these apps exist, and keeps them from being deleted until this transaction ends. Music
 * has nothing to show, and only passes when somebody asks for it.
 */
export async function requireApps(
  tx: Database,
  tenantId: string,
  ids: string[],
  kind: 'shown' | 'music' | 'any' = 'shown',
): Promise<void> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return;
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM apps
    WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${wanted}::uuid[])
      AND (${kind} = 'any' OR (type = ANY(${MUSIC_TYPES})) = (${kind} = 'music'))
    ORDER BY id FOR SHARE`;
  if (rows.length < wanted.length) {
    throw new BadRequestException('Some of these apps do not exist.');
  }
}

/** Screens only show what is published, so what they get cannot refer to anything else. */
export async function requirePublishedApps(
  tx: Database,
  tenantId: string,
  ids: string[],
): Promise<void> {
  const where = { tenantId, id: { in: ids }, publishedAt: null };
  if ((await tx.app.count({ where })) > 0) {
    throw new CodedException(
      APPS_NOT_PUBLISHED,
      'Publish the apps in this first.',
      HttpStatus.CONFLICT,
    );
  }
}

/** Where an app is shown: in a draft, in the version that screens show now, or on a held screen. */
async function appUsage(db: Database, tenantId: string, id: string): Promise<Usage[]> {
  const options = { select: { id: true, name: true }, orderBy: { name: 'asc' } } as const;
  const published = { published: { appIds: { has: id } } };
  const playlists = await db.playlist.findMany({
    where: { tenantId, OR: [{ items: { some: { appId: id } } }, { musicAppId: id }, published] },
    ...options,
  });
  const layouts = await db.layout.findMany({
    where: { tenantId, OR: [{ zones: { some: { appId: id } } }, { musicAppId: id }, published] },
    ...options,
  });
  const players = await db.player.findMany({
    where: { tenantId, hold: { appIds: { has: id } } },
    ...options,
  });
  return [
    ...playlists.map((row) => ({ type: 'playlist' as const, ...row })),
    ...layouts.map((row) => ({ type: 'layout' as const, ...row })),
    ...players.map((row) => ({ type: 'player' as const, ...row })),
  ];
}

/** Also the answer for an app of another tenant, so ids cannot be probed. */
function notFound(): NotFoundException {
  return new NotFoundException('This app does not exist.');
}
