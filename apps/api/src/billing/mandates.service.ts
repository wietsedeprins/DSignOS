import {
  INVOICE_PROVIDER,
  type InvoiceProvider,
  type MandateRow,
  providerKey,
  runningMandate,
  syncMandate,
} from '@dsignos/billing';
import type { Mandate, MandateCheckout } from '@dsignos/contracts';
import type { PrismaClient } from '@dsignos/database';
import {
  BadGatewayException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { type Actor, AuditService } from '../audit/audit.service.js';
import { DATABASE, isUniqueViolation } from '../database.js';
import { API_ENV, type ApiEnv } from '../env.js';

/** Permission of a customer to collect its invoices from a bank account or a card. */
@Injectable()
export class MandatesService {
  private readonly logger = new Logger(MandatesService.name);

  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    @Inject(INVOICE_PROVIDER) private readonly provider: InvoiceProvider | null,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly audit: AuditService,
  ) {}

  async start(
    actor: Actor & { tenantId: string; userId: string },
    termsVersion: number,
  ): Promise<MandateCheckout> {
    const { tenantId, userId } = actor;
    // Only the customer can give this permission.
    if (actor.supportReason) throw new ForbiddenException('Not in support mode.');
    const provider = this.needProvider();
    const profile = await this.db.billingProfile.findUnique({ where: { tenantId } });
    if (!profile) throw new ConflictException('The billing details are missing.');

    const running = await runningMandate(this.db, provider, tenantId);
    if (running) {
      const { status, checkoutUrl } = await this.ask(() => syncMandate(this.db, provider, running));
      if (status === 'pending' && checkoutUrl) return { checkoutUrl };
      if (status !== 'ended') throw new ConflictException('This is set up already.');
    }
    const before = await this.db.paymentMandate.findFirst({
      where: { tenantId, provider: providerKey(provider) },
      orderBy: { acceptedAt: 'desc' },
      select: { customerId: true },
    });
    const { checkoutUrl, ...ids } = await this.ask(() =>
      provider.startMandate({
        ...{ tenantId, name: profile.legalName, email: profile.email },
        returnUrl: `${this.env.WEB_ORIGIN}/klanten/${tenantId}/facturatie`,
        customerId: before?.customerId ?? null,
      }),
    );
    try {
      await this.db.$transaction(async (tx) => {
        const { id } = await tx.paymentMandate.create({
          data: {
            ...{ tenantId, provider: providerKey(provider), ...ids },
            ...{ acceptedById: userId, termsVersion },
          },
        });
        await this.audit.record(tx, actor, {
          action: 'mandate.started',
          resourceType: 'payment_mandate',
          resourceId: id,
          metadata: { termsVersion },
        });
      });
    } catch (error) {
      // Two clicks. The first payment of the other one counts.
      if (isUniqueViolation(error)) throw new ConflictException('This was just started.');
      throw error;
    }
    return { checkoutUrl };
  }

  /** For when the customer comes back from the payment provider. */
  async check(tenantId: string): Promise<void> {
    const provider = this.needProvider();
    const running = await runningMandate(this.db, provider, tenantId);
    if (running) await this.ask(() => syncMandate(this.db, provider, running));
  }

  /** What is being collected at this moment still goes on. */
  async end(actor: Actor & { tenantId: string }): Promise<void> {
    const { tenantId } = actor;
    const provider = this.needProvider();
    const running = await runningMandate(this.db, provider, tenantId);
    if (!running) throw new NotFoundException('There is nothing to end.');
    const { id, customerId } = running;
    // The first payment may have succeeded a moment ago.
    const { mandateId } = await this.ask(() => syncMandate(this.db, provider, running));
    if (mandateId) await this.ask(() => provider.revokeMandate({ customerId, mandateId }));
    await this.db.$transaction(async (tx) => {
      const { count } = await tx.paymentMandate.updateMany({
        where: { tenantId, id, status: { not: 'ended' } },
        data: { status: 'ended', endedAt: new Date() },
      });
      if (count === 0) return;
      await this.audit.record(tx, actor, {
        action: 'mandate.ended',
        resourceType: 'payment_mandate',
        resourceId: id,
      });
    });
  }

  private needProvider(): InvoiceProvider {
    if (!this.provider) throw new ConflictException('No payment provider is set up.');
    return this.provider;
  }

  private async ask<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      this.logger.error(`Provider: ${error instanceof Error ? error.message : 'unknown'}`);
      throw new BadGatewayException('The payment provider gives no usable answer.');
    }
  }
}

export const toMandate = ({ status, method, accountHint, acceptedAt }: MandateRow): Mandate => ({
  status: status as Mandate['status'],
  method,
  accountHint,
  acceptedAt: acceptedAt.toISOString(),
});
