import { z } from 'zod';
import { emailSchema, idSchema, nameSchema } from './common.js';
import { featureSchema, saveFeaturesSchema } from './features.js';
import { tenantSchema, tenantStatusSchema } from './tenants.js';

/** Sent with a request that adds something, so that a repeated request does not add it twice. */
export const IDEMPOTENCY_HEADER = 'Idempotency-Key';

/** Belgium, in percent. Invoices to other countries need other rules, so those are refused. */
export const VAT_RATE = 21;
export const PAYMENT_TERM_DAYS = 14;
/** For a customer without a subscription, such as one that is still trying things out. */
export const DEFAULT_STORAGE_GB = 20;
export const GB = 1024 ** 3;

/** A calendar month in Belgium, such as 2027-01. Contracts start and end with whole months. */
export const monthSchema = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, 'Use the form 2027-01');

const centsSchema = z.number().int().min(0).max(10_000_000);

/** Without VAT, like all prices here. */
export const planInputSchema = z.strictObject({
  name: nameSchema,
  screenPriceCents: centsSchema,
  storageGb: z.number().int().min(1).max(10_000),
  features: saveFeaturesSchema,
  /** What a customer may ask the AI in a month. 0 leaves the AI out. */
  aiRequests: z.number().int().min(0).max(100_000),
});
export type PlanInput = z.infer<typeof planInputSchema>;

export const updatePlanSchema = planInputSchema.extend({ active: z.boolean() }).partial();
export type UpdatePlan = z.infer<typeof updatePlanSchema>;

export const planSchema = z.object({
  id: idSchema,
  name: z.string(),
  screenPriceCents: z.number().int(),
  storageGb: z.number().int(),
  features: z.array(featureSchema),
  aiRequests: z.number().int(),
  /** Off: no longer offered. Customers who have it keep it. */
  active: z.boolean(),
});
export type Plan = z.infer<typeof planSchema>;

/** Checks the two check digits at the end. */
export function isEnterpriseNumber(digits: string): boolean {
  if (!/^[01]\d{9}$/.test(digits)) return false;
  return 97 - (Number(digits.slice(0, 8)) % 97) === Number(digits.slice(8));
}

export const enterpriseNumberSchema = z
  .string()
  .max(30)
  .transform((value) =>
    value
      .toUpperCase()
      .replace(/^\s*BE/, '')
      .replace(/[\s.]/g, ''),
  )
  .refine(isEnterpriseNumber, 'Must be a Belgian enterprise number');

const lineOfText = (max: number) => z.string().trim().min(1).max(max);

/** Who gets the invoices. */
export const billingProfileInputSchema = z.strictObject({
  legalName: lineOfText(120),
  enterpriseNumber: enterpriseNumberSchema,
  /** True for nearly every company. Decides whether invoices also go through Peppol. */
  vatLiable: z.boolean(),
  email: emailSchema,
  street: lineOfText(200),
  postalCode: z.string().regex(/^[1-9]\d{3}$/, 'Must be a Belgian postal code'),
  city: lineOfText(100),
});
export type BillingProfileInput = z.infer<typeof billingProfileInputSchema>;

export const billingProfileSchema = z.object({
  legalName: z.string(),
  enterpriseNumber: z.string(),
  vatLiable: z.boolean(),
  email: z.string(),
  street: z.string(),
  postalCode: z.string(),
  city: z.string(),
  country: z.literal('BE'),
});
export type BillingProfile = z.infer<typeof billingProfileSchema>;

export const subscriptionSchema = z.object({
  id: idSchema,
  plan: planSchema,
  /** The price agreed with this customer, which can differ from that of the plan. */
  screenPriceCents: z.number().int(),
  firstMonth: monthSchema,
  lastMonth: monthSchema.nullable(),
});
export type Subscription = z.infer<typeof subscriptionSchema>;

/** From `firstMonth` on this replaces what was agreed before. */
export const setSubscriptionSchema = z.strictObject({
  planId: idSchema,
  screenPriceCents: centsSchema,
  firstMonth: monthSchema,
});
export type SetSubscription = z.infer<typeof setSubscriptionSchema>;

export const endContractSchema = z.strictObject({
  /** The last month that is still invoiced. */
  lastMonth: monthSchema,
});
export type EndContract = z.infer<typeof endContractSchema>;

export const rentalSchema = z.object({
  id: idSchema,
  description: z.string(),
  quantity: z.number().int(),
  /** Per piece and per month. */
  unitPriceCents: z.number().int(),
  firstMonth: monthSchema,
  lastMonth: monthSchema.nullable(),
});
export type Rental = z.infer<typeof rentalSchema>;

export const createRentalSchema = z
  .strictObject({
    description: lineOfText(120),
    quantity: z.number().int().min(1).max(10_000),
    unitPriceCents: centsSchema,
    firstMonth: monthSchema,
    lastMonth: monthSchema.nullable().default(null),
  })
  .refine(({ firstMonth, lastMonth }) => lastMonth === null || lastMonth >= firstMonth, {
    path: ['lastMonth'],
    message: 'Must not be before the first month',
  });
export type CreateRental = z.infer<typeof createRentalSchema>;

/** Which text a customer agreed to when it gave permission to collect. Raise it when that changes. */
export const MANDATE_TERMS_VERSION = 1;

export const mandateSchema = z.object({
  /** Pending until the first small payment has succeeded. */
  status: z.enum(['pending', 'active']),
  /** As the payment provider calls it, such as directdebit or creditcard. */
  method: z.string().nullable(),
  /** The last four characters of the account or the card. */
  accountHint: z.string().nullable(),
  acceptedAt: z.iso.datetime(),
});
export type Mandate = z.infer<typeof mandateSchema>;

export const startMandateSchema = z.strictObject({
  /** The customer agrees that invoices are collected, and is told so in this version of the text. */
  accept: z.literal(true),
  termsVersion: z.literal(MANDATE_TERMS_VERSION),
});
export type StartMandate = z.infer<typeof startMandateSchema>;

/** Where the customer makes the first payment, which gives the permission. */
export const mandateCheckoutSchema = z.object({ checkoutUrl: z.url({ protocol: /^https$/ }) });
export type MandateCheckout = z.infer<typeof mandateCheckoutSchema>;

/** What a customer pays for, and what they use. */
export const billingOverviewSchema = z.object({
  profile: billingProfileSchema.nullable(),
  /** The one of this month, or else the first one to come. */
  subscription: subscriptionSchema.nullable(),
  /** Those that have not ended. */
  rentals: z.array(rentalSchema),
  /** Paired screens now. The number on the 1st of the month counts for the invoice. */
  screens: z.number().int(),
  storage: z.object({ usedBytes: z.number().int(), limitBytes: z.number().int() }),
  /** Automatic collection. Not available while no payment provider is set up. */
  collection: z.object({ available: z.boolean(), mandate: mandateSchema.nullable() }),
});
export type BillingOverview = z.infer<typeof billingOverviewSchema>;

export const customerBillingSchema = billingOverviewSchema.extend({
  tenant: tenantSchema,
  /** No reminders go out, whatever the settings say. */
  remindersPaused: z.boolean(),
  /** What this customer can use on top of its plan. */
  extraFeatures: z.array(featureSchema),
});
export type CustomerBilling = z.infer<typeof customerBillingSchema>;

export const invoiceStatusSchema = z.enum([
  /** Not sent yet: the amounts can still change. */
  'draft',
  /** On its way to the payment provider, or it is unclear whether it arrived. */
  'sending',
  'open',
  /** The customer has paid, and the bank still has to confirm it. */
  'pending',
  'paid',
  'overdue',
  /** Paid at first, and taken back by the customer or the bank. */
  'reversed',
  'cancelled',
  /** The payment provider could not make the invoice. */
  'failed',
]);
export type InvoiceStatus = z.infer<typeof invoiceStatusSchema>;

/** Delivery through Peppol, which companies in Belgium must use among each other. */
export const peppolStatusSchema = z.enum(['pending', 'delivered', 'failed']);
export type PeppolStatus = z.infer<typeof peppolStatusSchema>;

export const invoiceLineSchema = z.object({
  kind: z.enum(['screens', 'rental']),
  description: z.string(),
  quantity: z.number().int(),
  unitPriceCents: z.number().int(),
  /** In percent. */
  vatRate: z.number().int(),
});
export type InvoiceLine = z.infer<typeof invoiceLineSchema>;

export const invoiceSchema = z.object({
  id: idSchema,
  month: monthSchema,
  status: invoiceStatusSchema,
  /** Given by the payment provider, so there is only one series of numbers. */
  number: z.string().nullable(),
  subtotalCents: z.number().int(),
  vatCents: z.number().int(),
  totalCents: z.number().int(),
  lines: z.array(invoiceLineSchema),
  issuedAt: z.iso.datetime().nullable(),
  dueAt: z.iso.datetime().nullable(),
  paidAt: z.iso.datetime().nullable(),
  /** Collected by itself. */
  automatic: z.boolean(),
  /** When a payment did not arrive after all, or was taken back. */
  paymentFailedAt: z.iso.datetime().nullable(),
  /** When a reminder went out, the first one first. */
  remindedAt: z.array(z.iso.datetime()),
});
export type Invoice = z.infer<typeof invoiceSchema>;

/** What staff see. */
export const platformInvoiceSchema = invoiceSchema.extend({
  tenant: z.object({ id: idSchema, name: z.string() }),
  peppolStatus: peppolStatusSchema.nullable(),
  /** Why sending failed the last time. */
  error: z.string().nullable(),
  /** False while the customer has no billing details, without which nothing can be sent. */
  hasProfile: z.boolean(),
  /** Made with a test key: nobody has to pay it. */
  test: z.boolean(),
});
export type PlatformInvoice = z.infer<typeof platformInvoiceSchema>;

/** Invoices that are waiting for money. */
export const UNPAID_STATUSES = ['open', 'overdue', 'reversed'] as const satisfies InvoiceStatus[];

export const REMINDERS = 3;

/** What DSignOS does by itself. */
export const billingSettingsSchema = z.strictObject({
  /** Off: a person sends every invoice. */
  autoSend: z.boolean(),
  /** Drafts go out from this day of the month on, on working days. */
  autoSendDay: z.number().int().min(1).max(20),
  reminders: z.boolean(),
  /** How many days after the due date each reminder goes out. */
  reminderDays: z
    .array(z.number().int().min(1).max(90))
    .length(REMINDERS)
    .refine((days) => days.every((day, index) => index === 0 || day > (days[index - 1] ?? 0)), {
      message: 'Each reminder must come after the one before',
    }),
  /** Names in the last reminder which costs the law allows. DSignOS never charges them itself. */
  mentionCosts: z.boolean(),
});
export type BillingSettings = z.infer<typeof billingSettingsSchema>;

/** Works at once, unlike a change of plan. What it costs is agreed apart, for example as a rental. */
export const extraFeaturesSchema = z.strictObject({ features: saveFeaturesSchema });
export type ExtraFeatures = z.infer<typeof extraFeaturesSchema>;

export const pauseRemindersSchema = z.strictObject({ paused: z.boolean() });
export type PauseReminders = z.infer<typeof pauseRemindersSchema>;

/** Addresses at the payment provider. They can expire, so ask for them at the last moment. */
export const invoiceLinksSchema = z.object({
  payUrl: z.url({ protocol: /^https$/ }).nullable(),
  pdfUrl: z.url({ protocol: /^https$/ }).nullable(),
});
export type InvoiceLinks = z.infer<typeof invoiceLinksSchema>;

export const invoiceQuerySchema = z.strictObject({ month: monthSchema });
export type InvoiceQuery = z.infer<typeof invoiceQuerySchema>;

export const billingStatusSchema = z.object({
  /** Null while no payment provider is set up. Drafts can be made without one. */
  provider: z.object({ name: z.string(), mode: z.enum(['test', 'live']) }).nullable(),
  currentMonth: monthSchema,
});
export type BillingStatus = z.infer<typeof billingStatusSchema>;

export const setTenantStatusSchema = z.strictObject({
  status: tenantStatusSchema,
  /** Ends up in the audit log, which the customer can read. */
  reason: z.string().trim().min(5).max(500),
});
export type SetTenantStatus = z.infer<typeof setTenantStatusSchema>;
