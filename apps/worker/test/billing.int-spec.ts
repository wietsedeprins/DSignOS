import { randomUUID } from 'node:crypto';
import {
  INVOICE_PROVIDER,
  type InvoiceProvider,
  type ProviderInvoice,
  toDate,
} from '@dsignos/billing';
import type { PrismaClient } from '@dsignos/database';
import { type Mail, Mailer, parseEnv } from '@dsignos/server-kit';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BillingJobs } from '../src/billing/billing-jobs.js';
import { DATABASE } from '../src/database.js';
import { workerEnvSchema } from '../src/env.js';
import { WorkerModule } from '../src/worker.module.js';

const DAY = 24 * 60 * 60_000;
const MIDNIGHT = new Date('2027-01-31T23:00:00Z');

const get = vi.fn<InvoiceProvider['get']>();
const create = vi.fn<InvoiceProvider['create']>();
const getMandate = vi.fn<InvoiceProvider['getMandate']>();
const provider: InvoiceProvider = {
  ...{ name: 'mollie', mode: 'live', get, create },
  find: () => Promise.resolve(null),
  startMandate: () => Promise.reject(new Error('Not here')),
  getMandate,
  revokeMandate: () => Promise.resolve(),
};

let module: TestingModule;
let db: PrismaClient;
let jobs: BillingJobs;
const deliver = vi.fn<(mail: Mail) => Promise<boolean>>();
beforeAll(async () => {
  const env = parseEnv(workerEnvSchema, { ...process.env, CLAMD_URL: '', MOLLIE_API_KEY: '' });
  module = await Test.createTestingModule({ imports: [WorkerModule.forRoot(env)] })
    .overrideProvider(INVOICE_PROVIDER)
    .useValue(provider)
    .compile();
  db = module.get<PrismaClient>(DATABASE);
  jobs = module.get(BillingJobs);
  vi.spyOn(module.get(Mailer), 'deliver').mockImplementation(deliver);
});
afterAll(() => module.close());

const newTenant = () => db.tenant.create({ data: { name: 'Test', slug: randomUUID() } });

it('makes one draft per customer when the month begins in Belgium, and sends nothing', async () => {
  const { id: tenantId } = await newTenant();
  await db.rentalContract.create({
    data: {
      ...{ id: randomUUID(), tenantId, description: 'scherm', quantity: 1, unitPriceCents: 1000 },
      firstMonth: toDate('2027-02'),
    },
  });
  await jobs.run(new Date(MIDNIGHT.getTime() - 1));
  expect(await db.invoice.count({ where: { tenantId } })).toBe(0);
  await jobs.run(MIDNIGHT);
  await jobs.run(new Date(MIDNIGHT.getTime() + DAY));
  expect(await db.invoice.findMany({ where: { tenantId } })).toMatchObject([
    { status: 'draft', month: toDate('2027-02'), totalCents: 1210 },
  ]);
  expect(create).not.toHaveBeenCalled();
});

it('follows invoices until they are settled, and one bad answer does not stop the rest', async () => {
  const sent = async (status: string, changes: object = {}) => {
    const { id: tenantId } = await newTenant();
    const providerId = randomUUID();
    await db.invoice.create({
      data: {
        ...{ tenantId, month: toDate('2026-01'), status, providerId, provider: 'mollie' },
        ...{ subtotalCents: 100, vatCents: 21, totalCents: 121, recipient: {} },
        ...{ sendingAt: MIDNIGHT, ...changes },
      },
    });
    return providerId;
  };
  const broken = await sent('open');
  const open = await sent('open', { checkedAt: new Date(MIDNIGHT.getTime() - DAY) });
  const justChecked = await sent('open', { checkedAt: MIDNIGHT });
  const old = { checkedAt: new Date(0) };
  const paid = await sent('paid', { ...old, paidAt: new Date(MIDNIGHT.getTime() - 10 * DAY) });
  const settled = await sent('paid', { ...old, paidAt: new Date(MIDNIGHT.getTime() - 90 * DAY) });
  const inTestMode = await sent('open', { provider: 'mollie-test' });

  get.mockImplementation((providerId) => {
    if (providerId === broken) return Promise.reject(new Error('Mollie 503'));
    const answer: ProviderInvoice = {
      ...{ providerId, status: providerId === paid ? 'reversed' : 'overdue', number: '1' },
      ...{ totals: null, peppolStatus: null, payUrl: null, pdfUrl: null },
      ...{ issuedAt: null, dueAt: null, paidAt: null },
    };
    return Promise.resolve(answer);
  });
  await jobs.run(MIDNIGHT);

  const rows = await db.invoice.findMany({ where: { month: toDate('2026-01') } });
  const statusOf = (providerId: string) =>
    rows.find((row) => row.providerId === providerId)?.status;
  expect([broken, open, justChecked, paid, settled, inTestMode].map(statusOf)).toEqual([
    'open',
    'overdue',
    'open',
    'reversed',
    'paid',
    'open',
  ]);
});

const NOON = new Date('2027-03-03T11:00:00Z');
const daysAfter = (days: number, from = NOON) => new Date(from.getTime() + days * DAY);
const settings = (data: object) => db.billingSettings.update({ where: { id: 1 }, data });

const profile = {
  ...{ legalName: 'A BV', enterpriseNumber: '0403170701', vatLiable: true, street: 'Markt 1' },
  ...{ postalCode: '9000', city: 'Gent' },
};

async function invoiced(changes: object = {}, email = `${randomUUID()}@example.test`) {
  const { id: tenantId } = await newTenant();
  await db.billingProfile.create({ data: { tenantId, email, ...profile } });
  const { id } = await db.invoice.create({
    data: {
      ...{ tenantId, month: toDate('2027-03'), createdAt: daysAfter(-2) },
      ...{ subtotalCents: 1000, vatCents: 210, totalCents: 1210, ...changes },
    },
  });
  return { tenantId, id, email };
}

const answerWith = (status: ProviderInvoice['status'], changes: object = {}) => ({
  ...{ providerId: randomUUID(), status, number: '2027-0001', totals: null, peppolStatus: null },
  ...{ issuedAt: NOON, dueAt: NOON, paidAt: null, pdfUrl: null },
  ...{ payUrl: 'https://pay.example.test/', ...changes },
});

beforeEach(async () => {
  deliver.mockReset().mockResolvedValue(true);
  create.mockReset();
  getMandate.mockReset().mockRejectedValue(new Error('Mollie 503'));
  await settings({ autoSend: false, reminders: false, mentionCosts: false });
  await db.invoice.deleteMany();
});

describe('drafts', () => {
  it('go out by themselves from the chosen day on, once, and in office hours', async () => {
    const { id, tenantId } = await invoiced();
    create.mockImplementation(() => Promise.resolve(answerWith('open')));
    await jobs.run(NOON);
    expect(create).not.toHaveBeenCalled();
    await settings({ autoSend: true, autoSendDay: 4 });
    await jobs.run(NOON);
    await jobs.run(new Date('2027-03-04T18:00:00Z'));
    expect(create).not.toHaveBeenCalled();
    await jobs.run(daysAfter(1));
    await jobs.run(daysAfter(1));
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]?.[0]).toMatchObject({ invoiceId: id, mandate: null });
    const logged = await db.auditLog.findMany({ where: { tenantId, action: 'invoice.sent' } });
    expect(logged).toMatchObject([{ actorUserId: null, metadata: { automatic: true } }]);
  });

  it('wait for a person when they are new, old, or have a problem', async () => {
    await settings({ autoSend: true, autoSendDay: 1 });
    await invoiced({ createdAt: NOON });
    await invoiced({ month: toDate('2027-02') });
    await invoiced({ error: 'Mollie 422' });
    await invoiced({ subtotalCents: 0, vatCents: 0, totalCents: 0 });
    const { tenantId } = await invoiced();
    await db.tenant.update({ where: { id: tenantId }, data: { status: 'suspended' } });
    const nameless = await invoiced();
    await db.billingProfile.deleteMany({ where: { tenantId: nameless.tenantId } });
    await jobs.run(NOON);
    expect(create).not.toHaveBeenCalled();
  });

  it('wait while it is unclear whether a mandate still works, and then use it', async () => {
    await settings({ autoSend: true, autoSendDay: 1 });
    const { tenantId, id } = await invoiced();
    await db.paymentMandate.create({
      data: {
        ...{ tenantId, provider: 'mollie', customerId: 'cst_1', paymentId: 'tr_1' },
        ...{ mandateId: 'mdt_1', status: 'active', termsVersion: 1 },
      },
    });
    create.mockResolvedValue(answerWith('pending'));
    await jobs.run(NOON);
    expect(await db.invoice.findFirst({ where: { id } })).toMatchObject({ status: 'draft' });
    getMandate.mockResolvedValue({
      ...{ status: 'active', mandateId: 'mdt_1', method: 'directdebit', accountHint: '7034' },
      checkoutUrl: null,
    });
    await jobs.run(NOON);
    expect(create.mock.calls[0]?.[0].mandate).toEqual({ customerId: 'cst_1', mandateId: 'mdt_1' });
    expect(await db.invoice.findFirst({ where: { id } })).toMatchObject({
      ...{ status: 'pending', automatic: true },
    });
  });
});

describe('reminders', () => {
  const late = (changes: object = {}) =>
    invoiced({
      ...{ status: 'overdue', provider: 'mollie', providerId: randomUUID(), recipient: {} },
      ...{ sendingAt: daysAfter(-20), dueAt: daysAfter(-4), checkedAt: NOON, ...changes },
    });
  const dueAt = daysAfter(-4);

  it('go to who gets the invoices, one by one, and stop when it is paid', async () => {
    get.mockImplementation((providerId) =>
      Promise.resolve({ ...answerWith('overdue', { dueAt }), providerId }),
    );
    const { id, tenantId, email } = await late();
    await jobs.run(NOON);
    expect(deliver).not.toHaveBeenCalled();
    await settings({ reminders: true });
    await Promise.all([jobs.run(NOON), jobs.run(NOON)]);
    await jobs.run(daysAfter(1));
    expect(deliver).toHaveBeenCalledTimes(1);
    const mail = deliver.mock.calls[0]?.[0];
    expect(mail?.to).toBe(email);
    expect(mail?.text).toContain('https://pay.example.test/');
    expect(mail?.text).toContain(`/klanten/${tenantId}/facturatie`);

    await jobs.run(daysAfter(7));
    expect(deliver.mock.calls[1]?.[0].subject).toMatch(/^Tweede herinnering/);
    // Paid just before the last one.
    get.mockImplementation((providerId) =>
      Promise.resolve({ ...answerWith('paid', { paidAt: NOON }), providerId }),
    );
    await jobs.run(daysAfter(19));
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(await db.invoiceReminder.count({ where: { invoiceId: id } })).toBe(2);
  });

  it('are not sent in the evening, at the weekend, when paused or for test invoices', async () => {
    await settings({ reminders: true });
    get.mockImplementation((providerId) =>
      Promise.resolve({ ...answerWith('overdue', { dueAt }), providerId }),
    );
    const { tenantId } = await late();
    await late({ provider: 'mollie-test' });
    await jobs.run(new Date('2027-03-03T19:00:00Z'));
    await jobs.run(new Date('2027-03-06T11:00:00Z'));
    await db.billingProfile.update({ where: { tenantId }, data: { remindersPaused: true } });
    await jobs.run(NOON);
    expect(deliver).not.toHaveBeenCalled();
    await db.billingProfile.update({ where: { tenantId }, data: { remindersPaused: false } });
    await jobs.run(NOON);
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it('are tried again an hour after the mail server refused', async () => {
    await settings({ reminders: true });
    get.mockImplementation((providerId) =>
      Promise.resolve({ ...answerWith('overdue', { dueAt }), providerId }),
    );
    await late();
    deliver.mockResolvedValueOnce(false);
    await jobs.run(NOON);
    await jobs.run(new Date(NOON.getTime() + 5 * 60_000));
    expect(deliver).toHaveBeenCalledTimes(1);
    await jobs.run(new Date(NOON.getTime() + 61 * 60_000));
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(await db.invoiceReminder.findMany()).toMatchObject([
      { stage: 1, sentAt: expect.any(Date) as Date },
    ]);
  });
});
