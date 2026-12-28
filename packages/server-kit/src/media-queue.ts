import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { type DefaultJobOptions, Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { InfrastructureEnv } from './env.js';
import type { MediaRef } from './media-storage.js';
import { INFRASTRUCTURE_ENV, REDIS } from './tokens.js';

export const MEDIA_QUEUE = 'media';

/**
 * `process` checks an upload, `purge` removes the files of deleted media, and `maintain` repairs
 * what went missing. Every job but the last names the tenant, and the worker looks the media up
 * within that tenant again.
 */
export type MediaJobName = 'process' | 'purge' | 'maintain';

const WEEK_IN_SECONDS = 7 * 24 * 3600;

export const MEDIA_JOB_OPTIONS: DefaultJobOptions = {
  attempts: 4,
  backoff: { type: 'exponential', delay: 10_000 },
  removeOnComplete: true,
  // Jobs that keep failing stay here for inspection. The media itself gets status `failed`.
  removeOnFail: { age: WEEK_IN_SECONDS, count: 1_000 },
};

/** Puts work for the worker in Redis. */
@Injectable()
export class MediaQueue implements OnModuleDestroy {
  readonly queue: Queue<MediaRef, void, MediaJobName>;

  constructor(
    @Inject(INFRASTRUCTURE_ENV) env: Pick<InfrastructureEnv, 'QUEUE_PREFIX'>,
    @Inject(REDIS) private readonly redis: Redis,
  ) {
    const logger = new Logger(MediaQueue.name);
    this.queue = new Queue(MEDIA_QUEUE, {
      connection: redis,
      prefix: env.QUEUE_PREFIX,
      defaultJobOptions: MEDIA_JOB_OPTIONS,
    });
    this.queue.on('error', (error) => logger.debug(`Queue: ${error.message}`));
  }

  /** Replaces the remains of an earlier job that failed. Does nothing while one still runs. */
  async process({ tenantId, assetId }: MediaRef): Promise<void> {
    this.requireRedis();
    await this.queue.remove(assetId);
    await this.queue.add('process', { tenantId, assetId }, { jobId: assetId });
  }

  async purge({ tenantId, assetId }: MediaRef): Promise<void> {
    this.requireRedis();
    const jobId = `purge-${assetId}`;
    // The regular maintenance asks again, so a purge that failed does not have to stay.
    await this.queue.add('purge', { tenantId, assetId }, { jobId, removeOnFail: true });
  }

  /** What became of the job that processes this media, or null when there is none. */
  async stateOf(assetId: string): Promise<'open' | 'failed' | null> {
    const state = await this.queue.getJobState(assetId);
    if (state === 'unknown') return null;
    return state === 'failed' ? 'failed' : 'open';
  }

  async onModuleDestroy(): Promise<void> {
    // Without a connection there is nothing to close, and BullMQ would wait for one.
    if (this.redis.status === 'ready') await this.queue.close();
  }

  /** The queue itself waits for the first connection, and a request must not wait along. */
  private requireRedis(): void {
    if (this.redis.status !== 'ready') throw new Error('Redis is not connected');
  }
}
