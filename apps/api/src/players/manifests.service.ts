import { createHash } from 'node:crypto';
import {
  appDataSchema,
  layoutSnapshotSchema,
  type MenuData,
  menuOf,
  playlistSnapshotSchema,
  screenAppSchema,
} from '@dsignos/contracts';
import { type Database, Prisma, type PrismaClient } from '@dsignos/database';
import {
  type AppFeedsReply,
  assetsOf,
  canonicalJson,
  feedAppsOf,
  type Manifest,
  type ManifestContent,
  manifestContentSchema,
  type ManifestReply,
  ManifestSigner,
  manifestSchema,
} from '@dsignos/player-protocol';
import { isFinished } from '@dsignos/scheduling';
import { MediaStorage } from '@dsignos/server-kit';
import { Inject, Injectable } from '@nestjs/common';
import { ScreenAdsService } from '../ads/screen-ads.service.js';
import { loadCatalog } from '../catalog/catalog-rows.js';
import { DATABASE } from '../database.js';
import { API_ENV, type ApiEnv } from '../env.js';
import type { PlayerContext } from '../identity/access.js';
import { type Limit, RateLimiter } from '../identity/rate-limiter.js';
import { MINUTE } from '../identity/tokens.js';
import { choicesFor } from '../schedules/choices.js';
import { appIdsIn, appsPart, withHold } from './holds.js';
import { lockPlayer } from './player-credentials.js';

const MANIFEST_PER_PLAYER: Limit = { name: 'manifest', max: 60, windowMs: 5 * MINUTE };
const FEEDS_PER_PLAYER: Limit = { name: 'app-data', max: 60, windowMs: 5 * MINUTE };
/** To see what a screen showed before, and to go back to it. */
const KEEP_VERSIONS = 20;

/** Freezes what one player shows into a numbered manifest, and signs it. */
@Injectable()
export class ManifestsService {
  private signer: ManifestSigner | undefined;

  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly storage: MediaStorage,
    private readonly limiter: RateLimiter,
    private readonly ads: ScreenAdsService,
  ) {}

  /** What a device must remember when it is paired. */
  get publicKey(): string {
    return this.key().publicKey;
  }

  /** `have` is the version that the player shows, or undefined to get the manifest anyway. */
  async forPlayer(player: PlayerContext, have?: number): Promise<ManifestReply> {
    const { tenantId, playerId } = player;
    await this.limiter.consume(MANIFEST_PER_PLAYER, playerId);
    // One moment for all queries, so that a manifest never mixes two states.
    const planned = await this.db.$transaction(
      async (tx) => {
        const current = await contentFor(tx, player);
        const hold = await tx.playerHold.findUnique({
          where: { tenantId_playerId: { tenantId, playerId } },
          select: { content: true },
        });
        return hold
          ? withHold(current, manifestContentSchema.parse(hold.content), new Date())
          : current;
      },
      { isolationLevel: 'RepeatableRead' },
    );
    // Also on a screen that was put back: what is no longer approved must not return.
    const ads = await this.ads.forScreen(player, placementsIn(planned));
    const content = { ...planned, ...(ads.length > 0 && { ads }) };
    const { version, payload } = await this.latest(player, content, have ?? 0);
    if (version === have) return { manifest: null };

    // The files of the version that was stored, which another request may have made just now.
    const assets = assetsOf(manifestSchema.parse(JSON.parse(payload)));
    const files = await this.db.mediaFile.findMany({
      where: {
        tenantId,
        kind: 'original',
        assetId: { in: assets.map(({ mediaId }) => mediaId) },
      },
      select: { sha256: true, objectKey: true },
    });
    const downloads = await Promise.all(
      files.map(async ({ sha256, objectKey }) => [
        sha256,
        await this.storage.signDownload(objectKey),
      ]),
    );
    return {
      manifest: {
        ...this.key().sign(payload),
        downloads: Object.fromEntries(downloads) as Record<string, string>,
      },
    };
  }

  /**
   * What the apps in the newest manifest need, such as the weather and the products of a menu. `have`
   * is the digest of what the player has.
   */
  async feedsForPlayer(player: PlayerContext, have?: string): Promise<AppFeedsReply> {
    const { tenantId, playerId } = player;
    await this.limiter.consume(FEEDS_PER_PLAYER, playerId);
    const newest = await this.db.playerManifest.findFirst({
      where: { tenantId, playerId },
      orderBy: { version: 'desc' },
      select: { payload: true },
    });
    const manifest = newest && manifestSchema.parse(JSON.parse(newest.payload));
    const ids = manifest ? feedAppsOf(manifest) : [];
    const rows = await this.db.appFeed.findMany({
      where: { tenantId, appId: { in: ids }, data: { not: Prisma.DbNull } },
      select: { appId: true, data: true },
    });
    const apps = Object.fromEntries(
      rows.map(({ appId, data }) => [appId, appDataSchema.parse(data)]),
    );
    const menus = await menusFor(this.db, tenantId, manifest?.apps ?? {});
    // Apart, because players before 0.10 refuse everything when `apps` holds a type they do not know.
    const data = { apps, ...(Object.keys(menus).length > 0 && { more: menus }) };
    const digest = createHash('sha256').update(canonicalJson(data)).digest('hex');
    if (digest === have) return { feeds: null };
    const issuedAt = new Date().toISOString();
    return { feeds: this.key().signFeeds(canonicalJson({ playerId, issuedAt, digest, ...data })) };
  }

  /** The newest stored version, after adding one when the contents have changed. */
  private async latest(
    { tenantId, playerId }: PlayerContext,
    content: ManifestContent,
    have: number,
  ): Promise<{ version: number; payload: string }> {
    const digest = createHash('sha256').update(canonicalJson(content)).digest('hex');
    const findNewest = (db: Database) =>
      db.playerManifest.findFirst({
        where: { tenantId, playerId },
        orderBy: { version: 'desc' },
        select: { version: true, payload: true, digest: true },
      });
    const isCurrent = (found: { version: number; digest: string } | null) =>
      // A player can be ahead when the database was restored. It refuses lower versions.
      found !== null && found.digest === digest && found.version >= have;

    const known = await findNewest(this.db);
    if (known && isCurrent(known)) return known;
    return this.db.$transaction(async (tx) => {
      await lockPlayer(tx, tenantId, playerId);
      const newest = await findNewest(tx);
      if (newest && isCurrent(newest)) return newest;
      const version = Math.max(newest?.version ?? 0, have) + 1;
      const manifest: Manifest = { ...content, version, issuedAt: new Date().toISOString() };
      const payload = canonicalJson(manifest);
      await tx.playerManifest.create({ data: { tenantId, playerId, version, digest, payload } });
      await tx.playerManifest.deleteMany({
        where: { tenantId, playerId, version: { lte: version - KEEP_VERSIONS } },
      });
      return { version, payload };
    });
  }

  /** Made when it is first needed, because generating the API description has no settings. */
  private key(): ManifestSigner {
    return (this.signer ??= new ManifestSigner(this.env.MANIFEST_SIGNING_SECRET));
  }
}

/**
 * The menus in a manifest, with the products and prices of now. Also on a screen that was put back
 * to an earlier version: old prices must never return.
 */
async function menusFor(
  db: Database,
  tenantId: string,
  apps: NonNullable<Manifest['apps']>,
): Promise<Record<string, MenuData>> {
  const menus = Object.entries(apps).flatMap(([id, app]) => {
    const { data } = screenAppSchema.safeParse(app);
    return data?.type === 'menu' ? [[id, data.settings.categoryIds] as const] : [];
  });
  if (menus.length === 0) return {};
  const wanted = [...new Set(menus.flatMap(([, categoryIds]) => categoryIds))];
  const catalog = await loadCatalog(db, tenantId, wanted);
  return Object.fromEntries(
    menus.map(([id, categoryIds]) => [id, menuOf(catalog, categoryIds)] as const),
  );
}

const placementsIn = ({ playlists }: ManifestContent): string[] => [
  ...new Set(
    Object.values(playlists).flatMap(({ adSlots = [] }) =>
      adSlots.map(({ placementId }) => placementId),
    ),
  ),
];

async function contentFor(
  tx: Database,
  { tenantId, playerId }: PlayerContext,
): Promise<ManifestContent> {
  const player = await tx.player.findUniqueOrThrow({
    where: { tenantId_id: { tenantId, id: playerId } },
    select: {
      id: true,
      screenGroupId: true,
      location: { select: { timezone: true } },
      tenant: { select: { defaultTimezone: true } },
    },
  });
  const now = new Date();
  const choices = (await choicesFor(tx, tenantId, player))
    // What is over would only keep files on the player.
    .filter(({ rule }) => rule === null || !isFinished(rule, now))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const idsOf = (type: 'playlist' | 'layout') =>
    choices.flatMap(({ content }) => (content.type === type ? [content.id] : []));

  const layoutRows = await tx.layout.findMany({
    where: { tenantId, id: { in: idsOf('layout') } },
    select: { id: true, published: { select: { snapshot: true } } },
  });
  const layouts = layoutRows.map(
    ({ id, published }) => [id, layoutSnapshotSchema.parse(published?.snapshot)] as const,
  );
  const inLayouts = layouts.flatMap(([, { zones }]) =>
    zones.flatMap(({ content }) => (content.type === 'playlist' ? [content.playlistId] : [])),
  );
  const playlistRows = await tx.playlist.findMany({
    where: { tenantId, id: { in: [...idsOf('playlist'), ...inLayouts] } },
    select: { id: true, published: { select: { snapshot: true } } },
  });
  const playlists = Object.fromEntries(
    playlistRows.map(({ id, published }) => [
      id,
      playlistSnapshotSchema.parse(published?.snapshot),
    ]),
  );
  const shown = { playlists, layouts: Object.fromEntries(layouts) };
  const apps = await tx.app.findMany({
    where: { tenantId, id: { in: appIdsIn(shown) } },
    select: { id: true, type: true, settings: true },
  });
  return {
    schemaVersion: 1,
    playerId,
    timezone: player.location?.timezone ?? player.tenant.defaultTimezone,
    program: choices.map(({ id, level, priority, createdAt, rule, content }) => ({
      ...{ id, level, priority, createdAt: createdAt.toISOString() },
      rule: rule && {
        timezone: rule.timezone,
        startsAt: rule.startsAt.toISOString(),
        endsAt: rule.endsAt?.toISOString() ?? null,
        recurrence: rule.recurrence && {
          weekdays: [...rule.recurrence.weekdays],
          until: rule.recurrence.until,
        },
      },
      content: { type: content.type, id: content.id },
    })),
    ...shown,
    // Not `source`: where the data comes from can be a secret of the customer.
    ...appsPart(
      Object.fromEntries(
        apps.map(({ id, type, settings }) => [id, screenAppSchema.parse({ type, settings })]),
      ),
    ),
  };
}
