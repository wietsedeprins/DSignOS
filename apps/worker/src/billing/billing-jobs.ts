import {
  INVOICE_PROVIDER,
  type InvoiceProvider,
  monthAt,
  prepareMonth,
  syncInvoices,
} from '@dsignos/billing';
import type { PrismaClient } from '@dsignos/database';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { DATABASE } from '../database.js';

const EVERY = 5 * 60_000;

/**
 * Makes the drafts of a new month and keeps track of what was sent. It never sends an invoice: a
 * platform admin does that. Several workers can do this at once.
 */
@Injectable()
export class BillingJobs implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(BillingJobs.name);
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;

  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    @Inject(INVOICE_PROVIDER) private readonly provider: InvoiceProvider | null,
  ) {}

  onApplicationBootstrap(): void {
    const start = () => {
      this.running ??= this.run(new Date())
        .catch(this.report)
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
    const made = await prepareMonth(this.db, monthAt(now), this.report);
    if (made > 0) this.logger.log(`Made ${made} draft invoices`);
    if (this.provider) await syncInvoices(this.db, this.provider, now, this.report);
  }

  private readonly report = (error: unknown): void => {
    this.logger.error(`Invoices: ${error instanceof Error ? error.message : 'unknown'}`);
  };
}
