import type { PlaybackBatch, PlaybackReceipt } from '@dsignos/contracts';
import type { PrismaClient } from '@dsignos/database';
import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { DATABASE } from '../database.js';
import type { PlayerContext } from '../identity/access.js';
import { type Limit, RateLimiter } from '../identity/rate-limiter.js';
import { MINUTE } from '../identity/tokens.js';

/** Enough to send a week without a connection within half an hour. */
const BATCHES_PER_PLAYER: Limit = { name: 'playback', max: 150, windowMs: 5 * MINUTE };
const CLOCK_TOLERANCE = 5 * MINUTE;

@Injectable()
export class PlaybackService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly limiter: RateLimiter,
  ) {}

  /** Events can come late and more than once. The player drops them after this answer. */
  async store(
    { tenantId, playerId }: PlayerContext,
    batchId: string,
    { events }: PlaybackBatch,
  ): Promise<PlaybackReceipt> {
    await this.limiter.consume(BATCHES_PER_PLAYER, playerId);
    const latest = Date.now() + CLOCK_TOLERANCE;
    if (events.some(({ endedAt }) => Date.parse(endedAt) > latest)) {
      throw new BadRequestException('An event lies in the future.');
    }
    const { count } = await this.db.playbackEvent.createMany({
      data: events.map((event) => ({ ...event, tenantId, playerId, batchId })),
      skipDuplicates: true,
    });
    return { stored: count };
  }
}
