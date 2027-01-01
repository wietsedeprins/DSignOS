import type { PrismaClient } from '@dsignos/database';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { DATABASE } from '../database.js';

const DAY = 24 * 60 * 60_000;
const EVERY = DAY / 4;
/** About thirteen months. The privacy page of the website promises this. */
const KEEP = 395 * DAY;

/** Removes old visits of people who agreed to cookies on the website, and then who made them. */
@Injectable()
export class VisitRetention implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(VisitRetention.name);
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;

  constructor(@Inject(DATABASE) private readonly db: PrismaClient) {}

  onApplicationBootstrap(): void {
    const start = () => {
      this.running ??= this.run(new Date())
        .catch((error: unknown) => {
          this.logger.error(`Old visits: ${error instanceof Error ? error.message : 'unknown'}`);
        })
        .finally(() => (this.running = undefined));
    };
    this.timer = setInterval(start, EVERY);
    start();
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.running;
  }

  async run(now: Date): Promise<void> {
    await this.db.websiteVisit.deleteMany({
      where: { startedAt: { lt: new Date(now.getTime() - KEEP) } },
    });
    // Not a visitor whose first visit is being written at this moment.
    const settled = new Date(now.getTime() - DAY);
    await this.db.websiteVisitor.deleteMany({
      where: { visits: { none: {} }, firstSeenAt: { lt: settled } },
    });
  }
}
