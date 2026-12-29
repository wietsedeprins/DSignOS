import {
  type CreatePlayer,
  type Page,
  type PageQuery,
  type PairRequest,
  type Player,
  type PlayerDetail,
  type UpdatePlayer,
} from '@dsignos/contracts';
import { type Database, Prisma, type PrismaClient } from '@dsignos/database';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { type Limit, RateLimiter } from '../identity/rate-limiter.js';
import { DAY, hashToken, HOUR } from '../identity/tokens.js';
import { toPage } from '../validation.js';
import { toCommand } from './commands.service.js';
import { lockPlayer, PlayerCredentials } from './player-credentials.js';
import { PLAYER, telemetryOf, toPlayer, toPlayers } from './player-row.js';
import { ScreenshotsService } from './screenshots.service.js';

// Room for a large installation, and far too few attempts to guess a code.
const PAIR_PER_TENANT: Limit = { name: 'pair-tenant', max: 100, windowMs: HOUR };

/** Managing players from the dashboard. */
@Injectable()
export class PlayersService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly credentials: PlayerCredentials,
    private readonly screenshots: ScreenshotsService,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string, { cursor, limit }: PageQuery): Promise<Page<Player>> {
    const rows = await this.db.player.findMany({
      where: { tenantId, ...(cursor === undefined ? {} : { id: { gt: cursor } }) },
      include: PLAYER,
      orderBy: { id: 'asc' },
      take: limit + 1,
    });
    const { items, nextCursor } = toPage(
      rows,
      limit,
      (row) => row.id,
      (row) => row,
    );
    return { items: await toPlayers(this.db, tenantId, items), nextCursor };
  }

  async get(tenantId: string, id: string): Promise<PlayerDetail> {
    const row = await this.db.player.findUnique({
      where: { tenantId_id: { tenantId, id } },
      include: {
        ...PLAYER,
        commands: { orderBy: { createdAt: 'desc' }, take: 10 },
        outages: { orderBy: { startedAt: 'desc' }, take: 10 },
      },
    });
    if (!row) throw notFound();
    return {
      ...(await toPlayer(this.db, tenantId, row)),
      telemetry: telemetryOf(row),
      commands: row.commands.map(toCommand),
      screenshot: await this.screenshots.linkTo(row),
      playback: await this.playbackOf(tenantId, id),
      outages: row.outages.map(({ startedAt, endedAt }) => ({
        startedAt: startedAt.toISOString(),
        endedAt: endedAt?.toISOString() ?? null,
      })),
    };
  }

  private async playbackOf(tenantId: string, playerId: string) {
    const recently = { tenantId, playerId, startedAt: { gte: new Date(Date.now() - DAY) } };
    const { _count, _max } = await this.db.playbackEvent.aggregate({
      where: { ...recently, result: 'completed' },
      _count: true,
      _max: { endedAt: true },
    });
    const errors = await this.db.playbackEvent.findMany({
      where: { ...recently, result: 'error' },
      select: { startedAt: true, mediaId: true, errorCode: true },
      orderBy: { startedAt: 'desc' },
      take: 5,
    });
    const media = await this.db.mediaAsset.findMany({
      where: { tenantId, id: { in: errors.map(({ mediaId }) => mediaId) } },
      select: { id: true, name: true },
    });
    const names = new Map(media.map(({ id, name }) => [id, name]));
    return {
      completed: _count,
      lastAt: _max.endedAt?.toISOString() ?? null,
      errors: errors.map(({ startedAt, ...error }) => ({
        ...error,
        at: startedAt.toISOString(),
        mediaName: names.get(error.mediaId) ?? null,
      })),
    };
  }

  async create(context: TenantContext, input: CreatePlayer): Promise<Player> {
    const { tenantId } = context;
    return this.db.$transaction(async (tx) => {
      await requirePlace(tx, tenantId, input);
      const row = await tx.player.create({ data: { ...input, tenantId }, include: PLAYER });
      await this.audit.record(tx, context, {
        action: 'player.created',
        resourceType: 'player',
        resourceId: row.id,
      });
      return toPlayer(tx, tenantId, row);
    });
  }

  async update(context: TenantContext, id: string, data: UpdatePlayer): Promise<Player> {
    const { tenantId } = context;
    return this.db.$transaction(async (tx) => {
      await requirePlace(tx, tenantId, data);
      if (data.screenGroupId !== undefined) {
        // Its place in a wall belongs to the group that it leaves.
        await tx.player.updateMany({
          where: {
            ...{ tenantId, id },
            // A comparison with NULL is never true.
            NOT: { screenGroupId: data.screenGroupId },
          },
          data: { wallColumn: null, wallRow: null },
        });
      }
      const { count } = await tx.player.updateMany({ where: { tenantId, id }, data });
      if (count === 0) throw notFound();
      await this.audit.record(tx, context, {
        action: 'player.updated',
        resourceType: 'player',
        resourceId: id,
        metadata: { fields: Object.keys(data) },
      });
      const row = await tx.player.findUniqueOrThrow({
        where: { tenantId_id: { tenantId, id } },
        include: PLAYER,
      });
      return toPlayer(tx, tenantId, row);
    });
  }

  async remove(context: TenantContext, id: string): Promise<void> {
    const { tenantId } = context;
    const screenshot = await this.db.$transaction(async (tx) => {
      if (!(await lockPlayer(tx, tenantId, id))) throw notFound();
      const { screenshotKey } = await tx.player.delete({
        where: { tenantId_id: { tenantId, id } },
      });
      await this.audit.record(tx, context, {
        action: 'player.deleted',
        resourceType: 'player',
        resourceId: id,
      });
      return screenshotKey;
    });
    await this.screenshots.discard(screenshot);
  }

  /** Lets in the device that shows this code. A device that was paired before loses access. */
  async pair(context: TenantContext, id: string, { code }: PairRequest): Promise<Player> {
    const { tenantId } = context;
    await this.limiter.consume(PAIR_PER_TENANT, tenantId);
    const { player, screenshot } = await this.db.$transaction(async (tx) => {
      if (!(await lockPlayer(tx, tenantId, id))) throw notFound();
      const now = new Date();
      const request = await tx.pairingRequest.findFirst({
        where: { codeHash: hashToken(code), expiresAt: { gt: now } },
      });
      // Deleting it is what makes a code work once: of two people at the same time, one succeeds.
      const used =
        request && (await tx.pairingRequest.deleteMany({ where: { id: request.id } })).count > 0;
      if (!used) throw new BadRequestException('This pairing code is wrong or has expired.');
      await this.credentials.endAccess(tx, tenantId, id);
      // The new device does not know what the old one played, so it gets a new share of each booking.
      await tx.adBookingScreen.deleteMany({ where: { tenantId, playerId: id } });
      await tx.playerCredential.create({
        data: {
          tenantId,
          playerId: id,
          credentialHash: request.credentialHash,
          confirmedAt: now,
        },
      });
      const { screenshotKey } = await tx.player.findUniqueOrThrow({
        where: { tenantId_id: { tenantId, id } },
        select: { screenshotKey: true },
      });
      const row = await tx.player.update({
        where: { tenantId_id: { tenantId, id } },
        // Nothing of the previous device may look like it comes from this one.
        data: {
          pairedAt: now,
          lastSeenAt: null,
          lastHeartbeatAt: null,
          onlineSince: null,
          screenshotKey: null,
          screenshotAt: null,
          telemetry: Prisma.DbNull,
        },
        include: PLAYER,
      });
      await this.audit.record(tx, context, {
        action: 'player.paired',
        resourceType: 'player',
        resourceId: id,
      });
      return { player: await toPlayer(tx, tenantId, row), screenshot: screenshotKey };
    });
    await this.screenshots.discard(screenshot);
    return player;
  }

  /** For a stolen or replaced device. It must be paired again to come back. */
  async revokeAccess(context: TenantContext, id: string): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      if (!(await lockPlayer(tx, tenantId, id))) throw notFound();
      const credentials = await this.credentials.endAccess(tx, tenantId, id);
      await this.audit.record(tx, context, {
        action: 'player.access_revoked',
        resourceType: 'player',
        resourceId: id,
        metadata: { credentials },
      });
    });
  }
}

/** Also refuses a location or group of another tenant, with the same words. */
async function requirePlace(
  tx: Database,
  tenantId: string,
  { locationId, screenGroupId }: UpdatePlayer,
): Promise<void> {
  if (locationId && !(await tx.location.count({ where: { tenantId, id: locationId } }))) {
    throw new BadRequestException('This location does not exist.');
  }
  if (screenGroupId && !(await tx.screenGroup.count({ where: { tenantId, id: screenGroupId } }))) {
    throw new BadRequestException('This screen group does not exist.');
  }
}

/** Also the answer for a player of another tenant, so ids cannot be probed. */
function notFound(): NotFoundException {
  return new NotFoundException('This player does not exist.');
}
