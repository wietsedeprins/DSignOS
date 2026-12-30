import { type BillingProfile, billingProfileSchema, type InvoiceLine } from '@dsignos/contracts';
import type { Prisma, PrismaClient } from '@dsignos/database';
import { lockTenant } from './drafts.js';
import { mandateFor } from './mandates.js';
import { monthName, toMonth } from './months.js';
import {
  type InvoiceProvider,
  type ProviderInvoice,
  providerKey,
  ProviderRefusal,
} from './provider.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** A request to the provider takes 20 seconds at most, so after this it is certainly over. */
const UNCLEAR_AFTER = 2 * MINUTE;
const CHECK_OPEN_EVERY = 10 * MINUTE;
/** A direct debit can be taken back for eight weeks. */
const CHECK_PAID_FOR = 60 * DAY;
const BATCH = 100;

export type SendResult =
  | 'sent'
  /** The provider said no. The invoice is a draft again and says why. */
  | 'refused'
  /** No clear answer. The worker finds out what happened. */
  | 'unclear';

export type SendProblem = 'not_a_draft' | 'no_profile' | 'nothing_to_pay';

export function toBillingProfile(row: Prisma.BillingProfileGetPayload<object>): BillingProfile {
  // Leaves out the columns that the schema does not name.
  return billingProfileSchema.parse(row);
}

/**
 * Hands a draft to the provider. The claim in the database makes sure that two clicks send one
 * invoice.
 */
export async function sendInvoice(
  db: PrismaClient,
  provider: InvoiceProvider,
  { tenantId, id }: { tenantId: string; id: string },
): Promise<SendResult | SendProblem> {
  // Before the claim: when this fails, nothing has happened yet.
  const mandate = await mandateFor(db, provider, tenantId);
  const claimed = await db.$transaction(async (tx) => {
    await lockTenant(tx, tenantId);
    const invoice = await tx.invoice.findUnique({
      where: { tenantId_id: { tenantId, id } },
      include: { lines: { orderBy: { position: 'asc' } } },
    });
    if (invoice?.status !== 'draft') return 'not_a_draft' as const;
    if (invoice.totalCents === 0) return 'nothing_to_pay' as const;
    const profile = await tx.billingProfile.findUnique({ where: { tenantId } });
    if (!profile) return 'no_profile' as const;
    const recipient = toBillingProfile(profile);
    await tx.invoice.update({
      where: { tenantId_id: { tenantId, id } },
      data: {
        ...{ status: 'sending', sendingAt: new Date(), error: null },
        ...{ recipient, provider: providerKey(provider), automatic: mandate !== null },
      },
    });
    return { invoice, recipient };
  });
  if (typeof claimed === 'string') return claimed;

  const { invoice, recipient } = claimed;
  const month = monthName(toMonth(invoice.month));
  try {
    const answer = await provider.create({
      ...{ invoiceId: id, tenantId, recipient, lines: invoice.lines as InvoiceLine[], mandate },
      subject: `Je factuur van DSignOS voor ${month}`,
      text: `Beste,\n\nHierbij je factuur voor ${month}. ${
        mandate
          ? 'Je hoeft niets te doen: we innen het bedrag vanaf vandaag automatisch, zoals afgesproken.'
          : 'Je betaalt ze eenvoudig online.'
      }\n\nMet vriendelijke groeten,\nDSignOS`,
    });
    await store(db, { tenantId, id }, answer);
    return 'sent';
  } catch (error) {
    if (error instanceof ProviderRefusal) {
      await backToDraft(db, { tenantId, id }, error.message);
      return 'refused';
    }
    await db.invoice.updateMany({
      where: { tenantId, id, status: 'sending' },
      data: { error: messageOf(error) },
    });
    return 'unclear';
  }
}

/** Asks the provider how one invoice is doing. */
export async function syncInvoice(
  db: PrismaClient,
  provider: InvoiceProvider,
  { tenantId, id, providerId }: { tenantId: string; id: string; providerId: string },
): Promise<ProviderInvoice> {
  const answer = await provider.get(providerId);
  await store(db, { tenantId, id }, answer);
  return answer;
}

/**
 * Brings all invoices up to date. DSignOS asks and does not wait to be told, so it needs no address
 * that is open to the internet, and nobody can tell it lies about a payment.
 */
export async function syncInvoices(
  db: PrismaClient,
  provider: InvoiceProvider,
  now: Date,
  onError: (error: unknown) => void,
): Promise<void> {
  const before = (age: number) => new Date(now.getTime() - age);
  const mine = { provider: providerKey(provider) };

  const unclear = await db.invoice.findMany({
    where: { ...mine, status: 'sending', sendingAt: { lt: before(UNCLEAR_AFTER) } },
    take: BATCH,
  });
  for (const { tenantId, id, sendingAt } of unclear) {
    try {
      const since = new Date((sendingAt ?? now).getTime() - DAY);
      const found = await provider.find(id, since);
      if (found) await store(db, { tenantId, id }, found);
      else await backToDraft(db, { tenantId, id }, 'De factuur is niet aangekomen bij Mollie.');
    } catch (error) {
      onError(error);
    }
  }

  const due = await db.invoice.findMany({
    where: {
      ...mine,
      providerId: { not: null },
      OR: [
        {
          status: { in: ['open', 'pending', 'overdue', 'reversed'] },
          OR: [{ checkedAt: null }, { checkedAt: { lt: before(CHECK_OPEN_EVERY) } }],
        },
        { peppolStatus: 'pending', checkedAt: { lt: before(CHECK_OPEN_EVERY) } },
        {
          status: 'paid',
          paidAt: { gt: before(CHECK_PAID_FOR) },
          checkedAt: { lt: before(DAY) },
        },
      ],
    },
    orderBy: { checkedAt: { sort: 'asc', nulls: 'first' } },
    take: BATCH,
  });
  for (const { tenantId, id, providerId } of due) {
    try {
      if (providerId) await syncInvoice(db, provider, { tenantId, id, providerId });
    } catch (error) {
      onError(error);
      // To the back of the queue, so that one that always fails does not hold up the others.
      await db.invoice.updateMany({ where: { tenantId, id }, data: { checkedAt: now } });
    }
  }
}

async function store(
  db: PrismaClient,
  { tenantId, id }: { tenantId: string; id: string },
  answer: ProviderInvoice,
): Promise<void> {
  await db.$transaction(async (tx) => {
    await lockTenant(tx, tenantId);
    const known = await tx.invoice.findUnique({ where: { tenantId_id: { tenantId, id } } });
    // Another process may have been first, or gave up on this one: then the provider is still right.
    if (!known) return;
    const failed =
      ['pending', 'paid'].includes(known.status) &&
      ['open', 'overdue', 'reversed'].includes(answer.status);
    await tx.invoice.update({
      where: { tenantId_id: { tenantId, id } },
      data: {
        // The invoice of the provider is the legal one, also when it rounds differently.
        ...answer.totals,
        status: answer.status,
        providerId: answer.providerId,
        number: answer.number,
        peppolStatus: answer.peppolStatus,
        issuedAt: answer.issuedAt,
        dueAt: answer.dueAt,
        paidAt: answer.paidAt,
        checkedAt: new Date(),
        ...(failed && { paymentFailedAt: new Date() }),
        error: null,
      },
    });
    if (known.status === answer.status) return;
    await tx.auditLog.create({
      data: {
        ...{ tenantId, action: 'invoice.status_changed' },
        ...{ resourceType: 'invoice', resourceId: id },
        metadata: { from: known.status, to: answer.status },
      },
    });
  });
}

async function backToDraft(
  db: PrismaClient,
  { tenantId, id }: { tenantId: string; id: string },
  error: string,
): Promise<void> {
  await db.invoice.updateMany({
    where: { tenantId, id, status: 'sending', providerId: null },
    data: {
      ...{ status: 'draft', error, provider: null, recipient: undefined, sendingAt: null },
      automatic: false,
    },
  });
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message.slice(0, 500) : 'Unknown error';
