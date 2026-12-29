import {
  type CommandResult,
  type CommandType,
  type DeviceCredential,
  type Heartbeat,
  HEARTBEAT_SECONDS,
  type HeartbeatReply,
  OFFLINE_AFTER_SECONDS,
  type PairingOffer,
  type ServerTime,
} from '@dsignos/contracts';
import type { PrismaClient } from '@dsignos/database';
import {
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
import { createToken, hashToken, HOUR, inFuture, MINUTE } from '../identity/tokens.js';
import { ManifestsService } from './manifests.service.js';
import { MeasurementsService } from './measurements.service.js';
import { createPairingCode, formatPairingCode } from './pairing-code.js';
import { PlayerCredentials, ROTATE_AFTER } from './player-credentials.js';

// Room for installing a whole venue behind one internet address.
const OFFER_PER_IP: Limit = { name: 'pairing-offer-ip', max: 60, windowMs: 15 * MINUTE };
const HEARTBEAT_PER_PLAYER: Limit = { name: 'heartbeat', max: 60, windowMs: 5 * MINUTE };
const ROTATE_PER_PLAYER: Limit = { name: 'rotate', max: 10, windowMs: HOUR };
const ACK_PER_PLAYER: Limit = { name: 'command-ack', max: 60, windowMs: 5 * MINUTE };

// A screen in sync asks a few times in a row, every few minutes.
const TIME_PER_PLAYER: Limit = { name: 'time', max: 120, windowMs: 5 * MINUTE };

const OFFER_TTL = 15 * MINUTE;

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
    private readonly manifests: ManifestsService,
    private readonly measurements: MeasurementsService,
  ) {}

  /** Gives a device a code to show. Its credential opens nothing until the code is entered. */
  async offerPairing(ip: string): Promise<PairingOffer> {
    await this.limiter.consume(OFFER_PER_IP, ip);
    const code = createPairingCode();
    const { token, hash } = createToken();
    await this.db.pairingRequest.deleteMany({ where: { expiresAt: { lt: new Date() } } });
    await this.db.pairingRequest.create({
      data: { codeHash: hashToken(code), credentialHash: hash, expiresAt: inFuture(OFFER_TTL) },
    });
    return {
      code: formatPairingCode(code),
      credential: token,
      expiresInSeconds: OFFER_TTL / 1000,
      manifestKey: this.manifests.publicKey,
    };
  }

  async time({ playerId }: PlayerContext): Promise<ServerTime> {
    await this.limiter.consume(TIME_PER_PLAYER, playerId);
    // After everything that takes time, right before the answer.
    return { now: Date.now() };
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
    const before = await this.db.player.findUnique({
      where: { tenantId_id: { tenantId, id: playerId } },
      select: { lastSeenAt: true, onlineSince: true },
    });
    const silence = now.getTime() - (before?.lastSeenAt?.getTime() ?? 0);
    const wasOnline = silence < OFFLINE_AFTER_SECONDS * 1000;
    // Only a newer heartbeat counts, so a recorded one cannot make a dead player look alive.
    const { count } = await this.db.player.updateMany({
      where: {
        tenantId,
        id: playerId,
        OR: [{ lastHeartbeatAt: null }, { lastHeartbeatAt: { lt: sent } }],
      },
      data: {
        ...{ lastHeartbeatAt: sent, lastSeenAt: now, telemetry },
        onlineSince: (wasOnline && before?.onlineSince) || now,
      },
    });
    if (count === 0) throw new ConflictException('A newer heartbeat has already arrived.');

    await this.measurements.store(player, telemetry, now);
    if (telemetry.manifestVersion) {
      await this.db.playerManifest.updateMany({
        where: { tenantId, playerId, version: telemetry.manifestVersion, activatedAt: null },
        data: { activatedAt: now },
      });
    }

    const commands = await this.db.playerCommand.updateManyAndReturn({
      where: {
        tenantId,
        playerId,
        status: { in: ['queued', 'sent'] },
        expiresAt: { gt: now },
      },
      data: { status: 'sent' },
      select: { id: true, commandType: true, volume: true, createdAt: true },
    });
    commands.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const credential = await this.db.playerCredential.findFirst({
      where: { id: credentialId, tenantId },
      select: { createdAt: true },
    });
    return {
      playerId,
      heartbeatSeconds: HEARTBEAT_SECONDS,
      rotateCredential:
        credential !== null && now.getTime() - credential.createdAt.getTime() > ROTATE_AFTER,
      commands: commands.map(({ id, commandType, volume }) => ({
        id,
        type: commandType as CommandType,
        ...(volume !== null && { volume }),
      })),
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
      return { credential };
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
