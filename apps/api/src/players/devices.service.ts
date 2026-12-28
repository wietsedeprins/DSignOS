import {
  type CommandResult,
  type CommandType,
  type DeviceCredential,
  type Heartbeat,
  HEARTBEAT_SECONDS,
  type HeartbeatReply,
  type PairRequest,
} from '@dsignos/contracts';
import { Prisma, type PrismaClient } from '@dsignos/database';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database.js';
import type { PlayerContext } from '../identity/access.js';
import { type Limit, RateLimiter } from '../identity/rate-limiter.js';
import { hashToken, HOUR, MINUTE } from '../identity/tokens.js';
import { OPEN_TENANT_STATUSES } from '../tenants/tenant-status.js';
import { lockPlayer, PlayerCredentials, ROTATE_AFTER } from './player-credentials.js';

// Room for installing a whole venue behind one internet address.
const PAIR_PER_IP: Limit = { name: 'pair-ip', max: 60, windowMs: 15 * MINUTE };
const HEARTBEAT_PER_PLAYER: Limit = { name: 'heartbeat', max: 60, windowMs: 5 * MINUTE };
const ROTATE_PER_PLAYER: Limit = { name: 'rotate', max: 10, windowMs: HOUR };
const ACK_PER_PLAYER: Limit = { name: 'command-ack', max: 60, windowMs: 5 * MINUTE };

/** How far the clock of a player may be off. The Date header of the answer lets it correct that. */
const CLOCK_TOLERANCE = 5 * MINUTE;

/** What the player software asks for. */
@Injectable()
export class DevicesService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly credentials: PlayerCredentials,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
  ) {}

  /** Exchanges a pairing code for a credential. A device that was paired before loses access. */
  async pair({ code }: PairRequest, ip: string): Promise<DeviceCredential> {
    await this.limiter.consume(PAIR_PER_IP, ip);
    const codeHash = hashToken(code);
    return this.db.$transaction(async (tx) => {
      const found = await tx.pairingCode.findFirst({
        where: { codeHash, player: { tenant: { status: { in: OPEN_TENANT_STATUSES } } } },
      });
      if (!found) throw invalidCode();
      const { tenantId, playerId } = found;
      await lockPlayer(tx, tenantId, playerId);
      const now = new Date();
      // Checked again now that the player is locked: the code may just have been used or withdrawn.
      const { count } = await tx.pairingCode.updateMany({
        where: { id: found.id, tenantId, consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now },
      });
      if (count === 0) throw invalidCode();
      await this.credentials.endAccess(tx, tenantId, playerId);
      const credential = await this.credentials.issue(tx, tenantId, playerId);
      await tx.player.update({
        where: { tenantId_id: { tenantId, id: playerId } },
        // Nothing of the previous device may look like it comes from this one.
        data: {
          pairedAt: now,
          lastSeenAt: null,
          lastHeartbeatAt: null,
          telemetry: Prisma.DbNull,
        },
      });
      await this.audit.record(
        tx,
        { tenantId, playerId },
        { action: 'player.paired', resourceType: 'player', resourceId: playerId },
      );
      return { playerId, credential };
    });
  }

  async heartbeat(
    player: PlayerContext,
    { sentAt, ...telemetry }: Heartbeat,
  ): Promise<HeartbeatReply> {
    const { tenantId, playerId, credentialId } = player;
    await this.limiter.consume(HEARTBEAT_PER_PLAYER, playerId);
    const now = new Date();
    const sent = new Date(sentAt);
    if (Math.abs(now.getTime() - sent.getTime()) > CLOCK_TOLERANCE) {
      throw new ConflictException('The clock of this player is wrong. See the Date header.');
    }
    // Only a newer heartbeat counts, so a recorded one cannot make a dead player look alive.
    const { count } = await this.db.player.updateMany({
      where: {
        tenantId,
        id: playerId,
        OR: [{ lastHeartbeatAt: null }, { lastHeartbeatAt: { lt: sent } }],
      },
      data: { lastHeartbeatAt: sent, lastSeenAt: now, telemetry },
    });
    if (count === 0) throw new ConflictException('A newer heartbeat has already arrived.');

    const commands = await this.db.playerCommand.updateManyAndReturn({
      where: {
        tenantId,
        playerId,
        status: { in: ['queued', 'sent'] },
        expiresAt: { gt: now },
      },
      data: { status: 'sent' },
      select: { id: true, commandType: true, createdAt: true },
    });
    commands.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const credential = await this.db.playerCredential.findFirst({
      where: { id: credentialId, tenantId },
      select: { createdAt: true },
    });
    return {
      heartbeatSeconds: HEARTBEAT_SECONDS,
      rotateCredential:
        credential !== null && now.getTime() - credential.createdAt.getTime() > ROTATE_AFTER,
      commands: commands.map(({ id, commandType }) => ({ id, type: commandType as CommandType })),
    };
  }

  async rotate(player: PlayerContext): Promise<DeviceCredential> {
    const { tenantId, playerId } = player;
    await this.limiter.consume(ROTATE_PER_PLAYER, playerId);
    return this.db.$transaction(async (tx) => {
      const credential = await this.credentials.rotate(tx, player);
      if (credential === null) throw new UnauthorizedException('This player is not paired.');
      await this.audit.record(
        tx,
        { tenantId, playerId },
        { action: 'player.credential_rotated', resourceType: 'player', resourceId: playerId },
      );
      return { playerId, credential };
    });
  }

  /** Says how a command went. The same answer twice is fine: the first reply may have been lost. */
  async acknowledge(
    { tenantId, playerId }: PlayerContext,
    id: string,
    { result, error }: CommandResult,
  ): Promise<void> {
    await this.limiter.consume(ACK_PER_PLAYER, playerId);
    await this.db.$transaction(async (tx) => {
      const [command] = await tx.playerCommand.updateManyAndReturn({
        where: { id, tenantId, playerId, status: 'sent' },
        data: { status: result, error: error ?? null, finishedAt: new Date() },
      });
      if (!command) {
        const existing = await tx.playerCommand.findFirst({ where: { id, tenantId, playerId } });
        if (!existing) throw new NotFoundException('This command does not exist.');
        if (existing.status === result) return;
        throw new ConflictException('This command is not waiting for an answer.');
      }
      await this.audit.record(
        tx,
        { tenantId, playerId },
        {
          action: 'player.command_finished',
          resourceType: 'player',
          resourceId: playerId,
          metadata: { commandId: id, type: command.commandType, result },
        },
      );
    });
  }
}

/** The same answer for a wrong, used, withdrawn or expired code. */
function invalidCode(): BadRequestException {
  return new BadRequestException('This pairing code is not valid. Create a new one.');
}
