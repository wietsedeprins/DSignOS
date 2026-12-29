import { randomUUID } from 'node:crypto';
import {
  INVOICE_PROVIDER,
  type InvoiceProvider,
  type ProviderInvoice,
  toDate,
} from '@dsignos/billing';
import type { PrismaClient } from '@dsignos/database';
import { parseEnv } from '@dsignos/server-kit';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { BillingJobs } from '../src/billing/billing-jobs.js';
import { DATABASE } from '../src/database.js';
import { workerEnvSchema } from '../src/env.js';
import { WorkerModule } from '../src/worker.module.js';

const DAY = 24 * 60 * 60_000;
const MIDNIGHT = new Date('2027-01-31T23:00:00Z');

const get = vi.fn<InvoiceProvider['get']>();
const create = vi.fn<InvoiceProvider['create']>();
const provider: InvoiceProvider = {
  ...{ name: 'mollie', mode: 'live', get, create },
  find: () => Promise.resolve(null),
};

let module: TestingModule;
let db: PrismaClient;
let jobs: BillingJobs;
beforeAll(async () => {
  const env = parseEnv(workerEnvSchema, { ...process.env, CLAMD_URL: '', MOLLIE_API_KEY: '' });
  module = await Test.createTestingModule({ imports: [WorkerModule.forRoot(env)] })
    .overrideProvider(INVOICE_PROVIDER)
    .useValue(provider)
    .compile();
  db = module.get<PrismaClient>(DATABASE);
  jobs = module.get(BillingJobs);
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
