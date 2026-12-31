import { UNPAID_STATUSES } from '@dsignos/contracts';
import type { Database, Prisma, PrismaClient } from '@dsignos/database';
import {
  type InvoiceProvider,
  providerKey,
  type ProviderMandate,
  type ProviderMandateIds,
} from './provider.js';

const MINUTE = 60_000;
const CHECK_PENDING_EVERY = 10 * MINUTE;
const CHECK_ACTIVE_EVERY = 24 * 60 * MINUTE;
const BATCH = 100;

export type MandateRow = Prisma.PaymentMandateGetPayload<object>;

/** The permission that a customer gave and that has not ended, whether or not it works already. */
export function runningMandate(
  db: Database,
  provider: InvoiceProvider,
  tenantId: string,
): Promise<MandateRow | null> {
  return db.paymentMandate.findFirst({
    where: { tenantId, provider: providerKey(provider), status: { not: 'ended' } },
  });
}

/** Asks the provider how it is doing, and writes that down. */
export async function syncMandate(
  db: PrismaClient,
  provider: InvoiceProvider,
  row: MandateRow,
): Promise<ProviderMandate> {
  const answer = await provider.getMandate(row);
  await db.$transaction(async (tx) => {
    const { count } = await tx.paymentMandate.updateMany({
      // Somebody may have ended it in the meantime, and then it stays that way.
      where: { tenantId: row.tenantId, id: row.id, status: row.status },
      data: {
        ...{ status: answer.status, mandateId: answer.mandateId, checkedAt: new Date() },
        ...(answer.status === 'ended'
          ? { endedAt: new Date() }
          : { method: answer.method, accountHint: answer.accountHint }),
      },
    });
    if (count === 0 || answer.status === row.status) return;
    await tx.auditLog.create({
      data: {
        ...{ tenantId: row.tenantId, action: 'mandate.status_changed' },
        ...{ resourceType: 'payment_mandate', resourceId: row.id },
        metadata: { from: row.status, to: answer.status },
      },
    });
  });
  return answer;
}

/**
 * What to collect the next invoice with. Null when the customer pays by hand. That is also so while
 * an earlier collection failed and is not paid yet: trying again every month costs money each time.
 */
export async function mandateFor(
  db: PrismaClient,
  provider: InvoiceProvider,
  tenantId: string,
): Promise<ProviderMandateIds | null> {
  const row = await runningMandate(db, provider, tenantId);
  if (!row) return null;
  const failed = await db.invoice.count({
    where: {
      ...{ tenantId, provider: row.provider, automatic: true },
      ...{ status: { in: [...UNPAID_STATUSES] }, paymentFailedAt: { not: null } },
    },
  });
  if (failed > 0) return null;
  const { status, mandateId } = await syncMandate(db, provider, row);
  return status === 'active' && mandateId ? { customerId: row.customerId, mandateId } : null;
}

/** For customers who did not come back to the dashboard, and for banks that end a permission. */
export async function syncMandates(
  db: PrismaClient,
  provider: InvoiceProvider,
  now: Date,
  onError: (error: unknown) => void,
): Promise<void> {
  const before = (age: number) => ({ lt: new Date(now.getTime() - age) });
  const due = await db.paymentMandate.findMany({
    where: {
      provider: providerKey(provider),
      OR: [
        { status: { not: 'ended' }, checkedAt: null },
        { status: 'pending', checkedAt: before(CHECK_PENDING_EVERY) },
        { status: 'active', checkedAt: before(CHECK_ACTIVE_EVERY) },
      ],
    },
    orderBy: { checkedAt: { sort: 'asc', nulls: 'first' } },
    take: BATCH,
  });
  for (const row of due) {
    try {
      await syncMandate(db, provider, row);
    } catch (error) {
      onError(error);
      const { tenantId, id } = row;
      await db.paymentMandate.updateMany({ where: { tenantId, id }, data: { checkedAt: now } });
    }
  }
}
