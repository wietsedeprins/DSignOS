import type { PrismaClient } from '@dsignos/database';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { DATABASE } from './database.js';

const EVERY = 20_000;

/**
 * Writes down that the API is there to hear players. Without this, an hour of maintenance would
 * look like an outage of every screen of every customer.
 */
@Injectable()
export class Uptime implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(Uptime.name);
  private timer: NodeJS.Timeout | undefined;

  constructor(@Inject(DATABASE) private readonly db: PrismaClient) {}

  onApplicationBootstrap(): void {
    const beat = () =>
      void this.beat().catch((error: unknown) => {
        this.logger.warn(
          `Uptime not stored: ${error instanceof Error ? error.message : 'unknown'}`,
        );
      });
    beat();
    this.timer = setInterval(beat, EVERY);
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** After more than 90 seconds of silence, the time that it was up starts again. */
  async beat(): Promise<void> {
    await this.db.$executeRaw`
      INSERT INTO service_uptime AS known (service, since, seen_at) VALUES ('api', now(), now())
      ON CONFLICT (service) DO UPDATE SET seen_at = now(), since = CASE
        WHEN known.seen_at < now() - interval '90 seconds' THEN now() ELSE known.since END`;
  }
}
