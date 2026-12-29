import {
  CONVERSION_QUEUE,
  INFRASTRUCTURE_ENV,
  type InfrastructureEnv,
  MEDIA_QUEUE,
  type MediaJobName,
  MediaQueue,
  type MediaRef,
  REDIS,
} from '@dsignos/server-kit';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { type Job, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { MediaMaintenance } from './media-maintenance.js';
import { type Lane, MediaProcessor } from './media-processor.js';

const MAINTENANCE_INTERVAL = 5 * 60_000;

type MediaJob = Job<MediaRef, void, MediaJobName>;

/** Takes jobs from the media queue two at a time, and next to that converts one video. */
@Injectable()
export class MediaWorker implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(MediaWorker.name);
  private connection?: Redis;
  private workers: Worker<MediaRef, void, MediaJobName>[] = [];

  constructor(
    @Inject(INFRASTRUCTURE_ENV) private readonly env: InfrastructureEnv,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly queue: MediaQueue,
    private readonly processor: MediaProcessor,
    private readonly maintenance: MediaMaintenance,
  ) {}

  onApplicationBootstrap(): void {
    // A worker waits for jobs, so unlike a request it must keep waiting while Redis is away.
    this.connection = this.redis.duplicate({
      maxRetriesPerRequest: null,
      enableOfflineQueue: true,
    });
    // The shared connection already logs that Redis is gone.
    this.connection.on('error', () => undefined);
    const worker = this.start(MEDIA_QUEUE, 'check', 2);
    this.start(CONVERSION_QUEUE, 'convert', 1);
    worker.once('ready', () => {
      this.queue.queue
        .upsertJobScheduler(
          'maintain',
          { every: MAINTENANCE_INTERVAL },
          { name: 'maintain', opts: { attempts: 1, removeOnFail: true } },
        )
        .catch((error: unknown) => this.logger.error('Maintenance is not scheduled', error));
    });
  }

  private start(name: string, lane: Lane, concurrency: number) {
    const worker = new Worker<MediaRef, void, MediaJobName>(name, (job) => this.handle(job, lane), {
      ...{ connection: this.connection as Redis, prefix: this.env.QUEUE_PREFIX, concurrency },
    });
    worker.on('error', (error) => this.logger.debug(`Queue: ${error.message}`));
    worker.on('failed', (job, error) => {
      this.onFailed(job, error).catch((cause: unknown) => {
        // Maintenance compares the queue with the database, so it will see this one too.
        this.logger.error('Could not store a failure', cause);
      });
    });
    this.workers.push(worker);
    return worker;
  }

  async onModuleDestroy(): Promise<void> {
    // Lets running jobs finish. If the process is killed first, another worker takes them over.
    // Without Redis there is no way to finish, and BullMQ would wait for the connection.
    const connected = this.connection?.status === 'ready';
    if (!connected) this.connection?.disconnect();
    await Promise.all(this.workers.map((worker) => worker.close(!connected)));
    this.connection?.disconnect();
  }

  private async handle(job: MediaJob, lane: Lane): Promise<void> {
    switch (job.name) {
      case 'process':
        return this.processor.process(job.data, lane);
      case 'purge':
        return this.processor.purge(job.data);
      case 'maintain':
        return this.maintenance.run();
    }
  }

  private async onFailed(job: MediaJob | undefined, error: Error): Promise<void> {
    if (!job) return;
    const { attemptsMade, opts, finishedOn } = job;
    const subject = `${job.name} ${job.data.assetId ?? ''}`.trim();
    if (finishedOn === undefined) {
      this.logger.warn(`${subject} failed ${attemptsMade}/${opts.attempts}: ${error.message}`);
      return;
    }
    this.logger.error(`${subject} failed for good: ${error.message}`, error.stack);
    if (job.name === 'process') await this.processor.markFailed(job.data);
  }
}
