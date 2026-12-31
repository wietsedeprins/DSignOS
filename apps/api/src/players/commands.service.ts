import type { CommandType, GroupCommand, PlayerCommand, RequestCommand } from '@dsignos/contracts';
import type { Database, Prisma, PrismaClient } from '@dsignos/database';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { type Limit, RateLimiter } from '../identity/rate-limiter.js';
import { HOUR, inFuture, MINUTE } from '../identity/tokens.js';

const COMMANDS_PER_TENANT: Limit = { name: 'command-tenant', max: 300, windowMs: HOUR };
const GROUP_COMMANDS_PER_TENANT: Limit = { name: 'command-group', max: 60, windowMs: HOUR };
/** A player that returns after a day must not suddenly restart because of an old command. */
const COMMAND_TTL = 15 * MINUTE;

/** Of these, only the last choice counts. */
const ONE_CHOICE: CommandType[][] = [['set_volume'], ['tv_on', 'tv_off', 'tv_auto']];

type CommandRow = Prisma.PlayerCommandGetPayload<object>;

/** What people ask of players. A player gets it with its next heartbeat. */
@Injectable()
export class CommandsService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
  ) {}

  async forPlayer(
    context: TenantContext,
    playerId: string,
    command: RequestCommand,
  ): Promise<PlayerCommand> {
    await this.limiter.consume(COMMANDS_PER_TENANT, context.tenantId);
    return this.db.$transaction(async (tx) => {
      const { found, paired, queued } = await this.queue(tx, context, { id: playerId }, command);
      if (found === 0) throw new NotFoundException('This player does not exist.');
      if (paired === 0) throw new ConflictException('This player is not paired.');
      const [row] = queued;
      if (!row) throw new ConflictException('This command is already waiting.');
      return toCommand(row);
    });
  }

  /** For all players that are in the group at this moment. */
  async forGroup(
    context: TenantContext,
    screenGroupId: string,
    command: RequestCommand,
  ): Promise<GroupCommand> {
    const { tenantId } = context;
    await this.limiter.consume(GROUP_COMMANDS_PER_TENANT, tenantId);
    return this.db.$transaction(async (tx) => {
      if ((await tx.screenGroup.count({ where: { tenantId, id: screenGroupId } })) === 0) {
        throw new NotFoundException('This screen group does not exist.');
      }
      const { found, queued } = await this.queue(tx, context, { screenGroupId }, command);
      return { queued: queued.length, skipped: found - queued.length };
    });
  }

  private async queue(
    tx: Database,
    context: TenantContext,
    where: { id: string } | { screenGroupId: string },
    command: RequestCommand,
  ): Promise<{ found: number; paired: number; queued: CommandRow[] }> {
    const { tenantId } = context;
    const { type: commandType } = command;
    const volume = command.type === 'set_volume' ? command.volume : null;
    const players = await tx.player.findMany({ where: { tenantId, ...where }, select: ID });
    const ids = players.map(({ id }) => id);
    // The lock stops two people from queueing the same command at once. Always in the same order,
    // so that two groups with the same players do not wait for each other.
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM players WHERE tenant_id = ${tenantId}::uuid AND id = ANY(${ids}::uuid[])
      ORDER BY id FOR UPDATE`;
    const credentials = await tx.playerCredential.findMany({
      where: { tenantId, playerId: { in: ids }, revokedAt: null },
      select: { playerId: true },
      distinct: ['playerId'],
    });
    const open = {
      ...{ tenantId, playerId: { in: ids }, commandType },
      ...{ status: { in: ['queued', 'sent'] }, expiresAt: { gt: new Date() } },
    } satisfies Prisma.PlayerCommandWhereInput;
    const replaces = ONE_CHOICE.find((types) => types.includes(commandType));
    if (replaces) {
      await tx.playerCommand.updateMany({
        where: { ...open, commandType: { in: replaces } },
        data: { status: 'expired' },
      });
    }
    const waiting = await tx.playerCommand.findMany({ where: open, select: { playerId: true } });
    const busy = new Set(waiting.map(({ playerId }) => playerId));
    const receivers = credentials.filter(({ playerId }) => !busy.has(playerId));
    const queued = await tx.playerCommand.createManyAndReturn({
      data: receivers.map(({ playerId }) => ({
        ...{ tenantId, playerId, commandType, volume, expiresAt: inFuture(COMMAND_TTL) },
      })),
    });
    for (const { id, playerId } of queued) {
      await this.audit.record(tx, context, {
        action: 'player.command_requested',
        resourceType: 'player',
        resourceId: playerId,
        metadata: {
          ...{ commandId: id, type: commandType },
          ...(volume !== null && { volume }),
          ...('screenGroupId' in where && { screenGroupId: where.screenGroupId }),
        },
      });
    }
    return { found: locked.length, paired: credentials.length, queued };
  }
}

const ID = { id: true } as const;

export function toCommand(row: CommandRow): PlayerCommand {
  const open = row.status === 'queued' || row.status === 'sent';
  return {
    id: row.id,
    type: row.commandType as CommandType,
    volume: row.volume,
    status:
      open && row.expiresAt < new Date() ? 'expired' : (row.status as PlayerCommand['status']),
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}
