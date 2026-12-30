import { monthAt, readBillingSettings, reminderMail, saveBillingSettings } from '@dsignos/billing';
import type { BillingSettings } from '@dsignos/contracts';
import type { PrismaClient } from '@dsignos/database';
import { Mailer } from '@dsignos/server-kit';
import { BadGatewayException, Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database.js';
import { API_ENV, type ApiEnv } from '../env.js';

/** What DSignOS sends by itself. */
@Injectable()
export class BillingSettingsService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly audit: AuditService,
    private readonly mailer: Mailer,
  ) {}

  read(): Promise<BillingSettings> {
    return readBillingSettings(this.db);
  }

  async save(userId: string, settings: BillingSettings): Promise<BillingSettings> {
    await this.db.$transaction(async (tx) => {
      await saveBillingSettings(tx, settings);
      await this.audit.record(
        tx,
        { userId, tenantId: null },
        {
          action: 'billing_settings.updated',
          resourceType: 'billing_settings',
          metadata: { ...settings },
        },
      );
    });
    return settings;
  }

  /** Shows the texts, and that mail works. */
  async mailExamples(userId: string): Promise<void> {
    const { reminderDays, mentionCosts } = await this.read();
    const { email } = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true },
    });
    const now = new Date();
    for (const [index, days] of reminderDays.entries()) {
      const { subject, text } = reminderMail({
        ...{ stage: index + 1, of: reminderDays.length, mentionCosts, number: 'VOORBEELD' },
        ...{ month: monthAt(now), totalCents: 12_100, collectionFailed: false, payUrl: null },
        dueAt: new Date(now.getTime() - days * 24 * 60 * 60_000),
        dashboardUrl: `${this.env.WEB_ORIGIN}/facturatie`,
      });
      const mail = { to: email, subject: `[Voorbeeld] ${subject}`, text };
      if (!(await this.mailer.deliver(mail))) {
        throw new BadGatewayException('The mail server did not take the mail.');
      }
    }
  }
}
