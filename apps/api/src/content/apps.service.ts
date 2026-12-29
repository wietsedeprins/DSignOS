import { isDeepStrictEqual } from 'node:util';
import {
  type AgendaSource,
  type App,
  type AppDetail,
  appFeedSchema,
  type AppFeed,
  CHECKED_TYPES,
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
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { requireCategories } from '../catalog/catalog-rows.js';
import { DATABASE } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { toPage } from '../validation.js';
import { requireMedia } from './usage.js';

export const WITH_FEED = { feed: true } as const;
type AppRow = Prisma.AppGetPayload<{ include: typeof WITH_FEED }>;
type Source = WeatherSource | AgendaSource;

/**
 * Clocks, tickers, the weather and so on. There is no draft: like a schedule, a change applies as
 * soon as it is saved, on every screen that shows the app.
 */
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
          ...(addressOf(input) !== null && { feed: { create: {} } }),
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
      await tx.app.update({ where: key, data: { name, settings, ...(source && { source }) } });
      const address = addressOf(input);
      const isNewSource = address !== null && !isDeepStrictEqual(addressOf(before), address);
      if (isNewSource) {
        // What was fetched belongs to another place or calendar, so no screen may show it any more.
        await tx.appFeed.update({
          where: { tenantId_appId: { tenantId, appId: id } },
          data: {
            ...{ revision: { increment: 1 }, data: Prisma.DbNull, fetchedAt: null },
            ...{ nextFetchAt: new Date(), failures: 0, problem: null },
          },
        });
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

export function toApp({ id, name, type, settings, feed, updatedAt }: AppRow): App {
  return {
    ...{ id, name, app: screenAppSchema.parse({ type: type as AppType, settings }) },
    feed: feed && toFeed(feed),
    updatedAt: updatedAt.toISOString(),
  };
}

function toFeed({ data, fetchedAt, problem }: NonNullable<AppRow['feed']>): AppFeed {
  return appFeedSchema.parse({ data, problem, fetchedAt: fetchedAt?.toISOString() ?? null });
}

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

/** A menu or catalogue names categories, and music or an album names files. These must belong to this customer. */
async function requireContents(tx: Database, tenantId: string, input: SaveApp): Promise<void> {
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
