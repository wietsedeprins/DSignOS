import type { PrismaClient } from '@dsignos/database';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { DATABASE } from '../database.js';

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

const EVERY = 6 * HOUR;
/** What a customer showed of its own. Only useful to find out why something went wrong. */
const KEEP_OWN = 90 * DAY;
/** The proof for an advertiser, for longer than the longest booking and its invoice. */
const KEEP_ADS = 2 * 365 * DAY;
/** Small enough to never keep players waiting that send new events. */
const BATCH = 10_000;

/** Removes the playback log when nobody needs it any more. Several workers can do this at once. */
@Injectable()
export class PlaybackRetention implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(PlaybackRetention.name);
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private stopped = false;

  constructor(@Inject(DATABASE) private readonly db: PrismaClient) {}

  onApplicationBootstrap(): void {
    const start = () => {
      this.running ??= this.run(new Date())
        .catch((error: unknown) => {
          this.logger.error(`Playback log: ${error instanceof Error ? error.message : 'unknown'}`);
        })
        .finally(() => (this.running = undefined));
    };
    this.timer = setInterval(start, EVERY);
    start();
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    this.stopped = true;
    await this.running;
  }

  async run(now: Date): Promise<void> {
    const own = new Date(now.getTime() - KEEP_OWN);
    const ads = new Date(now.getTime() - KEEP_ADS);
    // One tenant at a time, because the index starts with it.
    for (const { id } of await this.db.tenant.findMany({ select: { id: true } })) {
      let removed = BATCH;
      while (removed === BATCH && !this.stopped) {
        removed = await this.db.$executeRaw`
          DELETE FROM playback_events WHERE ctid = ANY(ARRAY(
            SELECT ctid FROM playback_events
            WHERE tenant_id = ${id}::uuid AND started_at < ${own}
              AND (campaign_id IS NULL OR started_at < ${ads})
            LIMIT ${BATCH}))`;
      }
    }
  }
}
