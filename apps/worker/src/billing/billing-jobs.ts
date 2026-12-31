import {
  INVOICE_PROVIDER,
  type InvoiceProvider,
  monthAt,
  prepareMonth,
  sendDueDrafts,
  sendReminders,
  syncInvoices,
  syncMandates,
} from '@dsignos/billing';
import type { PrismaClient } from '@dsignos/database';
import { MAIL_ENV, type MailEnv, Mailer } from '@dsignos/server-kit';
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
 * Makes the drafts of a new month and keeps track of what was sent. It sends invoices and reminders
 * only when a platform admin has switched that on. Several workers can do this at once.
 */
@Injectable()
export class BillingJobs implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(BillingJobs.name);
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;

  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    @Inject(INVOICE_PROVIDER) private readonly provider: InvoiceProvider | null,
    @Inject(MAIL_ENV) private readonly env: MailEnv,
    private readonly mailer: Mailer,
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
    const { db, provider, report } = this;
    if (!provider) return;
    await syncInvoices(db, provider, now, report);
    await syncMandates(db, provider, now, report);
    const sent = await sendDueDrafts(db, provider, now, report);
    if (sent > 0) this.logger.log(`Sent ${sent} invoices`);
    const outgoing = {
      origin: this.env.WEB_ORIGIN,
      deliver: (mail: Parameters<Mailer['deliver']>[0]) => this.mailer.deliver(mail),
    };
    const reminded = await sendReminders(db, provider, now, outgoing, report);
    if (reminded > 0) this.logger.log(`Sent ${reminded} reminders`);
  }

  private readonly report = (error: unknown): void => {
    this.logger.error(`Invoices: ${error instanceof Error ? error.message : 'unknown'}`);
  };
}
