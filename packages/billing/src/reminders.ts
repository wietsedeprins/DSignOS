import { UNPAID_STATUSES } from '@dsignos/contracts';
import type { PrismaClient } from '@dsignos/database';
import { lockTenant } from './drafts.js';
import { sendInvoice, syncInvoice } from './invoices.js';
import { dayOfMonth, isOfficeHour, monthAt, toDate, toMonth } from './months.js';
import { type InvoiceProvider, providerKey } from './provider.js';
import { reminderMail } from './reminder-mail.js';
import { readBillingSettings } from './settings.js';

const DAY = 24 * 60 * 60_000;
/** Time to look at a draft, or to finish a contract, before it goes out by itself. */
const DRAFT_RESTS = DAY;
const RETRY_AFTER = DAY / 24;
const BATCH = 100;

/**
 * Sends the drafts of this month, if the platform admin has switched that on. Drafts with a problem
 * wait for a person, and so do those of customers without access.
 */
export async function sendDueDrafts(
  db: PrismaClient,
  provider: InvoiceProvider,
  now: Date,
  onError: (error: unknown) => void,
): Promise<number> {
  const { autoSend, autoSendDay } = await readBillingSettings(db);
  if (!autoSend || !isOfficeHour(now) || dayOfMonth(now) < autoSendDay) return 0;
  const drafts = await db.invoice.findMany({
    where: {
      ...{ status: 'draft', error: null, month: toDate(monthAt(now)), totalCents: { gt: 0 } },
      createdAt: { lte: new Date(now.getTime() - DRAFT_RESTS) },
      tenant: { status: { in: ['active', 'trial'] }, billingProfile: { isNot: null } },
    },
    select: { tenantId: true, id: true },
    orderBy: { createdAt: 'asc' },
    take: BATCH,
  });
  let sent = 0;
  for (const { tenantId, id } of drafts) {
    try {
      const result = await sendInvoice(db, provider, { tenantId, id });
      // Somebody else was first.
      if (result === 'not_a_draft') continue;
      await db.auditLog.create({
        data: {
          ...{ tenantId, action: 'invoice.sent', resourceType: 'invoice', resourceId: id },
          metadata: { result, automatic: true },
        },
      });
      if (result === 'sent') sent++;
    } catch (error) {
      onError(error);
    }
  }
  return sent;
}

export interface ReminderFactsOf {
  dueAt: Date | null;
  paymentFailedAt: Date | null;
  /** Of the reminders that went out, the first one first. */
  sentAt: readonly Date[];
}

/** The number of the reminder that it is time for, or null. */
export function dueReminder(
  { dueAt, paymentFailedAt, sentAt }: ReminderFactsOf,
  days: readonly number[],
  now: Date,
): number | null {
  const count = sentAt.length;
  const wait = days[count];
  if (!dueAt || wait === undefined) return null;
  // After a payment that was taken back, a customer gets the same time as others.
  const late = Math.max(dueAt.getTime(), paymentFailedAt?.getTime() ?? 0);
  if (now.getTime() < late + wait * DAY) return null;
  // Whoever is very late still gets them one by one.
  const previous = sentAt.at(-1);
  const between = (wait - (days[count - 1] ?? 0)) * DAY;
  if (previous && now.getTime() < previous.getTime() + between) return null;
  return count + 1;
}

interface Outgoing {
  /** Where the dashboard is. */
  origin: string;
  /** True when a mail server has taken it. */
  deliver: (mail: { to: string; subject: string; text: string }) => Promise<boolean>;
}

/**
 * Reminds customers of invoices that are late. Asks the provider first, so that nobody who has just
 * paid gets one. Never for invoices from test mode: those go to real addresses.
 */
export async function sendReminders(
  db: PrismaClient,
  provider: InvoiceProvider,
  now: Date,
  { origin, deliver }: Outgoing,
  onError: (error: unknown) => void,
): Promise<number> {
  const settings = await readBillingSettings(db);
  if (!settings.reminders || provider.mode !== 'live' || !isOfficeHour(now)) return 0;
  const { reminderDays, mentionCosts } = settings;
  const late = await db.invoice.findMany({
    where: {
      ...{ provider: providerKey(provider), status: { in: [...UNPAID_STATUSES] } },
      dueAt: { lte: new Date(now.getTime() - (reminderDays[0] ?? 1) * DAY) },
      tenant: { billingProfile: { remindersPaused: false } },
      // Those who had them all would otherwise fill the batch.
      reminders: { none: { stage: reminderDays.length, sentAt: { not: null } } },
    },
    select: {
      ...{ tenantId: true, id: true, providerId: true, dueAt: true, paymentFailedAt: true },
      reminders: { orderBy: { stage: 'asc' }, select: { sentAt: true, triedAt: true } },
    },
    orderBy: { dueAt: 'asc' },
  });

  let sent = 0;
  for (const { tenantId, id, providerId, reminders, ...dates } of late) {
    try {
      const sentAt = reminders.flatMap((one) => one.sentAt ?? []);
      const stage = dueReminder({ ...dates, sentAt }, reminderDays, now);
      const tried = reminders.find((one) => !one.sentAt)?.triedAt;
      if (!stage || !providerId) continue;
      if (tried && now.getTime() < tried.getTime() + RETRY_AFTER) continue;

      const { payUrl } = await syncInvoice(db, provider, { tenantId, id, providerId });
      const invoice = await claim(db, { tenantId, id, stage }, now);
      const to = invoice?.tenant.billingProfile?.email;
      if (!invoice?.dueAt || !to) continue;
      const delivered = await deliver({
        to,
        ...reminderMail({
          ...{ stage, of: reminderDays.length, mentionCosts, payUrl },
          ...{ number: invoice.number, totalCents: invoice.totalCents, dueAt: invoice.dueAt },
          month: toMonth(invoice.month),
          collectionFailed: invoice.automatic && invoice.paymentFailedAt !== null,
          dashboardUrl: `${origin}/klanten/${tenantId}/facturatie`,
        }),
      });
      if (!delivered) continue;
      await db.$transaction([
        db.invoiceReminder.updateMany({
          where: { tenantId, invoiceId: id, stage },
          data: { sentAt: now },
        }),
        db.auditLog.create({
          data: {
            ...{ tenantId, action: 'invoice.reminded', resourceType: 'invoice', resourceId: id },
            metadata: { stage },
          },
        }),
      ]);
      sent++;
    } catch (error) {
      onError(error);
    }
  }
  return sent;
}

/** Null when it was paid in the meantime, when somebody paused it, or when another worker has it. */
async function claim(
  db: PrismaClient,
  { tenantId, id, stage }: { tenantId: string; id: string; stage: number },
  now: Date,
) {
  return db.$transaction(async (tx) => {
    await lockTenant(tx, tenantId);
    const invoice = await tx.invoice.findFirst({
      where: {
        ...{ tenantId, id, status: { in: [...UNPAID_STATUSES] } },
        tenant: { billingProfile: { remindersPaused: false } },
      },
      include: {
        reminders: { where: { stage } },
        tenant: { select: { billingProfile: { select: { email: true } } } },
      },
    });
    const [known] = invoice?.reminders ?? [];
    if (known && (known.sentAt || now.getTime() < known.triedAt.getTime() + RETRY_AFTER)) {
      return null;
    }
    if (!invoice) return null;
    await tx.invoiceReminder.upsert({
      where: { tenantId_invoiceId_stage: { tenantId, invoiceId: id, stage } },
      create: { tenantId, invoiceId: id, stage, triedAt: now },
      update: { triedAt: now },
    });
    return invoice;
  });
}
