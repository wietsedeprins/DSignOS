import type { PrismaClient } from '@dsignos/database';
import { MediaQueue } from '@dsignos/server-kit';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { DATABASE } from '../database.js';
import { MediaProcessor } from './media-processor.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Much longer than an upload address stays valid. */
const ABANDONED_UPLOAD = DAY;
/** Enough time to read what was wrong with a file, or to try it again. */
const USELESS_MEDIA = 30 * DAY;
/** The API needs a moment between changing the status and queueing the job. */
const QUEUE_DELAY = MINUTE;
const BATCH = 500;

/** The database is the truth and Redis can lose jobs, so this looks for work that was left behind. */
@Injectable()
export class MediaMaintenance {
  private readonly logger = new Logger(MediaMaintenance.name);

  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly queue: MediaQueue,
    private readonly processor: MediaProcessor,
  ) {}

  async run(): Promise<void> {
    const before = (age: number) => ({ lt: new Date(Date.now() - age) });
    const { count } = await this.db.mediaAsset.updateMany({
      where: {
        OR: [
          { status: 'uploading', updatedAt: before(ABANDONED_UPLOAD) },
          { status: { in: ['rejected', 'failed'] }, updatedAt: before(USELESS_MEDIA) },
        ],
      },
      data: { status: 'deleted' },
    });
    if (count > 0) this.logger.log(`Cleaning up ${count} uploads that never became media`);

    const waiting = await this.db.mediaAsset.findMany({
      where: {
        OR: [{ status: 'deleted' }, { status: 'processing', updatedAt: before(QUEUE_DELAY) }],
      },
      select: { id: true, tenantId: true, status: true },
      orderBy: { updatedAt: 'asc' },
      take: BATCH,
    });
    for (const { id, tenantId, status } of waiting) {
      const ref = { tenantId, assetId: id };
      if (status === 'deleted') {
        await this.queue.purge(ref);
        continue;
      }
      const job = await this.queue.stateOf(id);
      if (job === null) await this.queue.process(ref);
      else if (job === 'failed') await this.processor.markFailed(ref);
    }
  }
}
