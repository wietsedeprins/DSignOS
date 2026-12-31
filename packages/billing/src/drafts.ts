import { DEFAULT_STORAGE_GB, GB, type InvoiceLine, VAT_RATE } from '@dsignos/contracts';
import type { Database, PrismaClient } from '@dsignos/database';
import { during, monthAt, monthName, toDate } from './months.js';
import { totalsOf } from './totals.js';

/** Screens that belong to a device now, whether or not that is switched on. */
export function countScreens(db: Database, tenantId: string): Promise<number> {
  return db.player.count({
    where: { tenantId, credentials: { some: { revokedAt: null, confirmedAt: { not: null } } } },
  });
}

/** How much media a customer may store, by the subscription of this month. */
export async function storageLimit(db: Database, tenantId: string, month: string): Promise<number> {
  return ((await planOf(db, tenantId, month))?.storageGb ?? DEFAULT_STORAGE_GB) * GB;
}

/** Null for a customer without a subscription in this month. */
export async function planOf(db: Database, tenantId: string, month: string) {
  const subscription = await db.subscription.findFirst({
    where: { tenantId, ...during(month) },
    select: { plan: { select: { storageGb: true, features: true, aiRequests: true } } },
  });
  return subscription?.plan ?? null;
}

/** What a customer has in storage. Deleted files are about to go, so those do not count. */
export async function usedStorage(db: Database, tenantId: string): Promise<number> {
  const { _sum } = await db.mediaAsset.aggregate({
    where: { tenantId, status: { not: 'deleted' } },
    _sum: { sizeBytes: true },
  });
  return Number(_sum.sizeBytes ?? 0);
}

/** Makes changes to the contracts and invoices of one customer wait for each other. */
export async function lockTenant(tx: Database, tenantId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM tenants WHERE id = ${tenantId}::uuid FOR UPDATE`;
  return rows.length > 0;
}

/**
 * Writes down what a customer owes for a month. Invoices that were sent stay as they are, and so do
 * drafts, unless `renew` asks to count again. False when there was nothing to do.
 */
export async function prepareDraft(
  db: PrismaClient,
  tenantId: string,
  month: string,
  options: { renew: boolean },
): Promise<boolean> {
  return db.$transaction(async (tx) => {
    if (!(await lockTenant(tx, tenantId))) return false;
    return writeDraft(tx, tenantId, month, options);
  });
}

/**
 * After a change to a contract: the draft of this month must not go out with the old agreement. The
 * caller has locked the tenant.
 */
export async function refreshDraft(tx: Database, tenantId: string, now: Date): Promise<void> {
  const month = monthAt(now);
  const draft = await tx.invoice.findFirst({
    where: { tenantId, month: toDate(month), status: 'draft' },
    select: { id: true },
  });
  if (draft) await writeDraft(tx, tenantId, month, { renew: true });
}

async function writeDraft(
  tx: Database,
  tenantId: string,
  month: string,
  options: { renew: boolean },
): Promise<boolean> {
  const known = await tx.invoice.findFirst({
    where: { tenantId, month: toDate(month), status: { notIn: ['cancelled', 'failed'] } },
    select: { id: true, status: true },
  });
  if (known && (known.status !== 'draft' || !options.renew)) return false;

  const lines = await linesFor(tx, tenantId, month);
  if (known) await tx.invoice.delete({ where: { tenantId_id: { tenantId, id: known.id } } });
  if (!lines) return known !== null;
  await tx.invoice.create({
    data: {
      ...(known && { id: known.id }),
      ...{ tenantId, month: toDate(month), ...totalsOf(lines) },
      lines: { create: lines.map((line, position) => ({ position, ...line })) },
    },
  });
  return true;
}

/** The draft of every customer with a contract in this month. One problem does not stop the rest. */
export async function prepareMonth(
  db: PrismaClient,
  month: string,
  onError: (error: unknown) => void,
): Promise<number> {
  const customers = await db.tenant.findMany({
    where: {
      OR: [
        { subscriptions: { some: during(month) } },
        { rentalContracts: { some: during(month) } },
      ],
      invoices: { none: { month: toDate(month), status: { notIn: ['cancelled', 'failed'] } } },
    },
    select: { id: true },
  });
  let made = 0;
  for (const { id } of customers) {
    try {
      if (await prepareDraft(db, id, month, { renew: false })) made++;
    } catch (error) {
      onError(error);
    }
  }
  return made;
}

/** Null when no contract counts in this month. */
async function linesFor(
  tx: Database,
  tenantId: string,
  month: string,
): Promise<InvoiceLine[] | null> {
  const subscription = await tx.subscription.findFirst({
    where: { tenantId, ...during(month) },
    include: { plan: { select: { name: true } } },
  });
  const rentals = await tx.rentalContract.findMany({
    where: { tenantId, ...during(month) },
    orderBy: [{ firstMonth: 'asc' }, { id: 'asc' }],
  });
  if (!subscription && rentals.length === 0) return null;

  const lines: InvoiceLine[] = [];
  const quantity = subscription ? await countScreens(tx, tenantId) : 0;
  if (subscription && quantity > 0) {
    lines.push({
      kind: 'screens',
      description: `DSignOS ${subscription.plan.name}, ${monthName(month)}, per scherm`,
      quantity,
      unitPriceCents: subscription.screenPriceCents,
      vatRate: VAT_RATE,
    });
  }
  for (const rental of rentals) {
    lines.push({
      kind: 'rental',
      description: `Huur ${rental.description}, ${monthName(month)}`,
      quantity: rental.quantity,
      unitPriceCents: rental.unitPriceCents,
      vatRate: VAT_RATE,
    });
  }
  return lines;
}
