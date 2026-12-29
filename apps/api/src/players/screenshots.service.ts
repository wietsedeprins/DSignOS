import { MAX_SCREENSHOT_BYTES } from '@dsignos/contracts';
import type { PrismaClient } from '@dsignos/database';
import { MediaStorage, screenshotKey } from '@dsignos/server-kit';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  PayloadTooLargeException,
} from '@nestjs/common';
import { DATABASE } from '../database.js';
import type { PlayerContext } from '../identity/access.js';
import { type Limit, RateLimiter } from '../identity/rate-limiter.js';
import { MINUTE } from '../identity/tokens.js';
import { lockPlayer } from './player-credentials.js';

const PER_PLAYER: Limit = { name: 'screenshot', max: 20, windowMs: 5 * MINUTE };
const JPEG_START = Buffer.from([0xff, 0xd8, 0xff]);

/** Keeps one picture per player: the last one that somebody asked for. */
@Injectable()
export class ScreenshotsService {
  private readonly logger = new Logger(ScreenshotsService.name);

  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly storage: MediaStorage,
    private readonly limiter: RateLimiter,
  ) {}

  /** Only accepted as the answer to a command. The player acknowledges that command afterwards. */
  async store(
    { tenantId, playerId }: PlayerContext,
    commandId: string,
    body: AsyncIterable<Buffer>,
  ): Promise<void> {
    await this.limiter.consume(PER_PLAYER, playerId);
    const asked = { id: commandId, tenantId, playerId, commandType: 'screenshot', status: 'sent' };
    const refusal = () => new ConflictException('Nobody is waiting for this screenshot.');
    if ((await this.db.playerCommand.count({ where: asked })) === 0) throw refusal();
    const bytes = await read(body);
    if (!bytes.subarray(0, 3).equals(JPEG_START)) {
      throw new BadRequestException('A screenshot must be a JPEG.');
    }
    const key = screenshotKey(tenantId, playerId, commandId);
    await this.storage.uploadBytes(key, bytes, 'image/jpeg');
    const previous = await this.db.$transaction(async (tx) => {
      await lockPlayer(tx, tenantId, playerId);
      // Another device can have been paired since. Its screen is not this one.
      if ((await tx.playerCommand.count({ where: asked })) === 0) return key;
      const where = { tenantId_id: { tenantId, id: playerId } };
      const { screenshotKey: old } = await tx.player.findUniqueOrThrow({ where });
      await tx.player.update({
        where,
        data: { screenshotKey: key, screenshotAt: new Date() },
      });
      return old === key ? null : old;
    });
    await this.discard(previous);
    if (previous === key) throw refusal();
  }

  async linkTo(row: { screenshotKey: string | null; screenshotAt: Date | null }) {
    if (row.screenshotKey === null || row.screenshotAt === null) return null;
    return {
      url: await this.storage.signDownload(row.screenshotKey),
      takenAt: row.screenshotAt.toISOString(),
    };
  }

  /** Call this after the commit. A file that stays behind is not worth failing for. */
  async discard(key: string | null): Promise<void> {
    if (key === null) return;
    await this.storage.delete(key).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : 'unknown';
      this.logger.error(`Could not remove ${key}: ${reason}`);
    });
  }
}

async function read(body: AsyncIterable<Buffer>): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.length;
    if (size > MAX_SCREENSHOT_BYTES) throw new PayloadTooLargeException('Too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
