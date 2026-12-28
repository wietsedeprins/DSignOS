import {
  type CommandType,
  type CreatePlayer,
  OFFLINE_AFTER_SECONDS,
  type Page,
  type PageQuery,
  type PairingCode,
  type Player,
  type PlayerCommand,
  type PlayerDetail,
  type PlayerStatus,
  type Telemetry,
  type UpdatePlayer,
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
import { type Limit, RateLimiter } from '../identity/rate-limiter.js';
import { hashToken, HOUR, inFuture, MINUTE } from '../identity/tokens.js';
import { toPage } from '../validation.js';
import { createPairingCode, formatPairingCode } from './pairing-code.js';
import { lockPlayer, PlayerCredentials } from './player-credentials.js';

const CODES_PER_TENANT: Limit = { name: 'pairing-code-tenant', max: 100, windowMs: HOUR };
const COMMANDS_PER_TENANT: Limit = { name: 'command-tenant', max: 300, windowMs: HOUR };
const PAIRING_CODE_TTL = 15 * MINUTE;
/** A player that returns after a day must not suddenly restart because of an old command. */
const COMMAND_TTL = 15 * MINUTE;

const PLAYER = {
  tenant: { select: { defaultTimezone: true } },
  location: { select: { id: true, name: true, timezone: true } },
  screenGroup: { select: { id: true, name: true } },
  credentials: { where: { revokedAt: null }, select: { id: true }, take: 1 },
} satisfies Prisma.PlayerInclude;

type PlayerRow = Prisma.PlayerGetPayload<{ include: typeof PLAYER }>;

/** Managing players from the dashboard. */
@Injectable()
export class PlayersService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly credentials: PlayerCredentials,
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
    return toPage(rows, limit, (row) => row.id, toPlayer);
  }

  async get(tenantId: string, id: string): Promise<PlayerDetail> {
    const row = await this.db.player.findUnique({
      where: { tenantId_id: { tenantId, id } },
      include: { ...PLAYER, commands: { orderBy: { createdAt: 'desc' }, take: 10 } },
    });
    if (!row) throw notFound();
    return {
      ...toPlayer(row),
      telemetry: row.telemetry as Telemetry | null,
      commands: row.commands.map(toCommand),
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
      return toPlayer(row);
    });
  }

  async update(context: TenantContext, id: string, data: UpdatePlayer): Promise<Player> {
    const { tenantId } = context;
    return this.db.$transaction(async (tx) => {
      await requirePlace(tx, tenantId, data);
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
      return toPlayer(row);
    });
  }

  async remove(context: TenantContext, id: string): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      const { count } = await tx.player.deleteMany({ where: { tenantId, id } });
      if (count === 0) throw notFound();
      await this.audit.record(tx, context, {
        action: 'player.deleted',
        resourceType: 'player',
        resourceId: id,
      });
    });
  }

  /** Replaces an earlier code. A device that is paired now keeps working until the code is used. */
  async createPairingCode(context: TenantContext, id: string): Promise<PairingCode> {
    const { tenantId } = context;
    await this.limiter.consume(CODES_PER_TENANT, tenantId);
    const code = createPairingCode();
    const expiresAt = inFuture(PAIRING_CODE_TTL);
    await this.db.$transaction(async (tx) => {
      if (!(await lockPlayer(tx, tenantId, id))) throw notFound();
      await tx.pairingCode.deleteMany({ where: { tenantId, playerId: id } });
      await tx.pairingCode.create({
        data: { tenantId, playerId: id, codeHash: hashToken(code), expiresAt },
      });
      await this.audit.record(tx, context, {
        action: 'player.pairing_code_created',
        resourceType: 'player',
        resourceId: id,
      });
    });
    return { code: formatPairingCode(code), expiresAt: expiresAt.toISOString() };
  }

  /** For a stolen or replaced device. Also withdraws a pairing code that was not used yet. */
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

  async requestCommand(
    context: TenantContext,
    id: string,
    commandType: CommandType,
  ): Promise<PlayerCommand> {
    const { tenantId } = context;
    await this.limiter.consume(COMMANDS_PER_TENANT, tenantId);
    return this.db.$transaction(async (tx) => {
      // The lock also stops two people from queueing the same command at once.
      if (!(await lockPlayer(tx, tenantId, id))) throw notFound();
      const credentials = await tx.playerCredential.count({
        where: { tenantId, playerId: id, revokedAt: null },
      });
      if (credentials === 0) throw new ConflictException('This player is not paired.');
      const waiting = await tx.playerCommand.count({
        where: {
          tenantId,
          playerId: id,
          commandType,
          status: { in: ['queued', 'sent'] },
          expiresAt: { gt: new Date() },
        },
      });
      if (waiting > 0) throw new ConflictException('This command is already waiting.');
      const row = await tx.playerCommand.create({
        data: { tenantId, playerId: id, commandType, expiresAt: inFuture(COMMAND_TTL) },
      });
      await this.audit.record(tx, context, {
        action: 'player.command_requested',
        resourceType: 'player',
        resourceId: id,
        metadata: { commandId: row.id, type: commandType },
      });
      return toCommand(row);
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

function statusOf({ pairedAt, lastSeenAt, credentials }: PlayerRow): PlayerStatus {
  if (pairedAt === null) return 'unpaired';
  if (credentials.length === 0) return 'revoked';
  const silence = Date.now() - (lastSeenAt?.getTime() ?? 0);
  return silence < OFFLINE_AFTER_SECONDS * 1000 ? 'online' : 'offline';
}

function toPlayer(row: PlayerRow): Player {
  const { location, screenGroup, tenant } = row;
  return {
    id: row.id,
    name: row.name,
    status: statusOf(row),
    location: location && { id: location.id, name: location.name },
    screenGroup,
    timezone: location?.timezone ?? tenant.defaultTimezone,
    pairedAt: row.pairedAt?.toISOString() ?? null,
    lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function toCommand(row: Prisma.PlayerCommandGetPayload<object>): PlayerCommand {
  const open = row.status === 'queued' || row.status === 'sent';
  return {
    id: row.id,
    type: row.commandType as CommandType,
    status:
      open && row.expiresAt < new Date() ? 'expired' : (row.status as PlayerCommand['status']),
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}
