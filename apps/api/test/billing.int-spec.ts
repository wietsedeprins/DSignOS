import { randomUUID } from 'node:crypto';
import {
  type InvoiceProvider,
  type InvoiceRequest,
  monthAt,
  monthBefore,
  type ProviderInvoice,
  ProviderRefusal,
  syncInvoices,
  toDate,
} from '@dsignos/billing';
import type {
  BillingOverview,
  CustomerBilling,
  Invoice,
  Page,
  Plan,
  PlatformInvoice,
  Rental,
  MediaUpload,
} from '@dsignos/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { newPlayer, pairDevice } from './support/device.js';
import { type Account, bodyOf, type Client, Harness } from './support/harness.js';

/** Behaves like Mollie, but every answer can be decided by a test. */
class FakeProvider implements InvoiceProvider {
  readonly name = 'mollie';
  readonly mode = 'test';
  requests: InvoiceRequest[] = [];
  made = new Map<string, ProviderInvoice>();
  next: 'accept' | 'refuse' | 'lose' | 'fail' = 'accept';

  async create(request: InvoiceRequest): Promise<ProviderInvoice> {
    this.requests.push(request);
    if (this.next === 'refuse') throw new ProviderRefusal('Mollie 422: unknown e-mail address');
    if (this.next === 'fail') throw new Error('Mollie 503: no explanation');
    const invoice: ProviderInvoice = {
      providerId: `invoice_${request.invoiceId}`,
      status: 'open',
      number: `T-${this.made.size + 1}`,
      totals: null,
      peppolStatus: 'pending',
      issuedAt: new Date(),
      dueAt: new Date(Date.now() + 14 * 24 * 60 * 60_000),
      paidAt: null,
      payUrl: 'https://pay.example.test/',
      pdfUrl: 'https://pay.example.test/pdf',
    };
    this.made.set(invoice.providerId, invoice);
    // Slow enough for a second click.
    await new Promise((done) => setTimeout(done, 50));
    if (this.next === 'lose') throw new Error('The connection was lost');
    return invoice;
  }

  get(providerId: string): Promise<ProviderInvoice> {
    const invoice = this.made.get(providerId);
    return invoice ? Promise.resolve(invoice) : Promise.reject(new Error('Mollie 404'));
  }

  find(invoiceId: string): Promise<ProviderInvoice | null> {
    return Promise.resolve(this.made.get(`invoice_${invoiceId}`) ?? null);
  }
}

const provider = new FakeProvider();
let harness: Harness;
let admin: Client & { account: Account };
beforeAll(async () => {
  harness = await Harness.start({ invoiceProvider: provider });
  admin = await harness.staff('platform_admin');
});
afterEach(() => (provider.next = 'accept'));
afterAll(() => harness.stop());

const month = monthAt(new Date());
const after = (count: number) => {
  const date = toDate(month);
  date.setUTCMonth(date.getUTCMonth() + count);
  return date.toISOString().slice(0, 7);
};

const profile = {
  legalName: 'Café BV',
  enterpriseNumber: 'BE 0403.170.701',
  vatLiable: true,
  email: 'Boekhouding@example.test',
  street: 'Markt 1',
  postalCode: '9000',
  city: 'Gent',
};

const newPlan = (changes: object = {}) =>
  bodyOf<Plan>(
    admin
      .postOnce('/platform/plans', {
        ...{ name: `Plan ${randomUUID()}`, screenPriceCents: 1500, storageGb: 50 },
        ...changes,
      })
      .expect(201),
  );

const billing = (tenantId: string) =>
  bodyOf<CustomerBilling>(admin.get(`/platform/tenants/${tenantId}/billing`).expect(200));

const subscribe = (tenantId: string, planId: string, changes: object = {}) =>
  admin.put(`/platform/tenants/${tenantId}/subscription`, {
    ...{ planId, screenPriceCents: 1200, firstMonth: month },
    ...changes,
  });

const rent = (tenantId: string, changes: object = {}, key?: string) =>
  admin.postOnce(
    `/platform/tenants/${tenantId}/rentals`,
    {
      description: 'scherm 43 inch',
      quantity: 2,
      unitPriceCents: 1000,
      firstMonth: month,
      ...changes,
    },
    key,
  );

async function invoicesOf(tenantId: string, prepare = true): Promise<PlatformInvoice[]> {
  const all = await bodyOf<PlatformInvoice[]>(
    prepare
      ? admin.post('/platform/invoices/prepare', { month }).expect(200)
      : admin.get(`/platform/invoices?month=${month}`).expect(200),
  );
  return all.filter(({ tenant }) => tenant.id === tenantId);
}

async function draftOf(tenantId: string): Promise<PlatformInvoice> {
  const [draft, ...more] = await invoicesOf(tenantId);
  if (!draft || more.length > 0) throw new Error('Expected one draft');
  return draft;
}

/** A customer with billing details, one paired screen, a subscription and rented screens. */
async function customer() {
  const tenantId = await harness.createTenant();
  const owner = await harness.member(tenantId, 'owner');
  const { id } = await newPlayer(owner);
  await pairDevice(harness, owner, id);
  await newPlayer(owner, { name: 'Nog in de doos' });
  await owner.put('/billing/profile', profile).expect(200);
  await subscribe(tenantId, (await newPlan()).id).expect(200);
  await rent(tenantId).expect(201);
  return { tenantId, owner };
}

const send = (id: string) =>
  bodyOf<PlatformInvoice>(admin.post(`/platform/invoices/${id}/send`).expect(200));

/** What the worker does, with the clock ahead so that everything is due. */
const sync = (minutes: number) =>
  syncInvoices(harness.db, provider, new Date(Date.now() + minutes * 60_000), (error) => {
    // Invoices of other tests are unknown to this provider.
    if (!String(error).includes('404')) throw error;
  });

describe('plans', () => {
  it('are made once, however often the request arrives', async () => {
    const key = randomUUID();
    const input = { name: `Plan ${key}`, screenPriceCents: 1500, storageGb: 50 };
    const make = () => admin.postOnce('/platform/plans', input, key).expect(201);
    expect((await make()).body).toEqual((await make()).body);
    await admin.postOnce('/platform/plans', input).expect(409);
    await admin.post('/platform/plans', input).expect(400);
  });

  it('can be changed without changing the price of a customer', async () => {
    const plan = await newPlan();
    const tenantId = await harness.createTenant();
    await subscribe(tenantId, plan.id).expect(200);
    await admin
      .patch(`/platform/plans/${plan.id}`, { screenPriceCents: 9900, storageGb: 1, active: false })
      .expect(200);
    const { subscription, storage } = await billing(tenantId);
    expect(subscription).toMatchObject({ screenPriceCents: 1200, plan: { active: false } });
    expect(storage).toEqual({ usedBytes: 0, limitBytes: 1024 ** 3 });
    await admin.patch(`/platform/plans/${randomUUID()}`, { active: false }).expect(404);
  });
});

describe('the agreement with a customer', () => {
  it('is only for platform admins to change, also in support mode', async () => {
    const tenantId = await harness.createTenant();
    const { id } = await newPlan();
    const agent = await harness.staff('support_agent');
    const owner = await harness.member(tenantId, 'owner');
    for (const client of [agent, owner]) {
      await client.get('/platform/plans').expect(403);
      await client.get(`/platform/tenants/${tenantId}/billing`).expect(403);
      await client
        .put(`/platform/tenants/${tenantId}/subscription`, {
          ...{ planId: id, screenPriceCents: 0, firstMonth: month },
        })
        .expect(403);
      await client.post('/platform/invoices/prepare', { month }).expect(403);
      await client.put(`/platform/tenants/${tenantId}/status`, { status: 'closed' }).expect(403);
    }
  });

  it('is seen by owners and admins, and by nobody else in the organisation', async () => {
    const { tenantId, owner } = await customer();
    const overview = await bodyOf<BillingOverview>(owner.get('/billing').expect(200));
    expect(overview).toMatchObject({
      profile: {
        legalName: 'Café BV',
        enterpriseNumber: '0403170701',
        email: 'boekhouding@example.test',
        country: 'BE',
      },
      subscription: { screenPriceCents: 1200, firstMonth: month, lastMonth: null },
      rentals: [{ description: 'scherm 43 inch', quantity: 2 }],
      screens: 1,
    });
    await (await harness.member(tenantId, 'admin')).get('/billing').expect(200);
    for (const role of ['editor', 'viewer', 'advertiser'] as const) {
      const member = await harness.member(tenantId, role);
      await member.get('/billing').expect(403);
      await member.get('/billing/invoices').expect(403);
      await member.put('/billing/profile', profile).expect(403);
    }
  });

  it('refuses billing details that cannot be right', async () => {
    const owner = await harness.member(await harness.createTenant(), 'owner');
    for (const wrong of [
      { enterpriseNumber: '0403170702' },
      { postalCode: '1012 AB' },
      { email: 'nobody' },
      { legalName: ' ' },
    ]) {
      await owner.put('/billing/profile', { ...profile, ...wrong }).expect(400);
    }
  });

  it('changes per month, and keeps what was before', async () => {
    const tenantId = await harness.createTenant();
    const [small, large] = [await newPlan(), await newPlan()];
    await subscribe(tenantId, small.id).expect(200);
    await subscribe(tenantId, large.id, { firstMonth: after(2) }).expect(200);
    // A change of mind: this replaces the plan for later.
    await subscribe(tenantId, large.id, { firstMonth: after(1), screenPriceCents: 1 }).expect(200);
    const rows = () =>
      harness.db.subscription.findMany({ where: { tenantId }, orderBy: { firstMonth: 'asc' } });
    expect(await rows()).toMatchObject([
      { planId: small.id, firstMonth: toDate(month), lastMonth: toDate(month) },
      { planId: large.id, firstMonth: toDate(after(1)), lastMonth: null },
    ]);
    expect((await billing(tenantId)).subscription?.plan.id).toBe(small.id);

    await subscribe(tenantId, small.id, { firstMonth: monthBefore(month) }).expect(409);
    await subscribe(tenantId, randomUUID()).expect(404);
    await subscribe(randomUUID(), small.id).expect(404);

    const end = (lastMonth: string) =>
      admin.put(`/platform/tenants/${tenantId}/subscription/end`, { lastMonth });
    await end('2025-01').expect(409);
    await end(month).expect(204);
    expect(await rows()).toMatchObject([{ planId: small.id, lastMonth: toDate(month) }]);
  });

  it('holds rented hardware, added once per key and ended by month', async () => {
    const [tenantId, other] = [await harness.createTenant(), await harness.createTenant()];
    const key = randomUUID();
    await rent(tenantId, {}, key).expect(201);
    await rent(tenantId, {}, key).expect(201);
    await rent(other, {}, key).expect(409);
    await rent(tenantId, { lastMonth: monthBefore(month) }).expect(400);
    expect((await billing(tenantId)).rentals).toHaveLength(1);

    const end = (tenant: string, lastMonth: string) =>
      admin.put(`/platform/tenants/${tenant}/rentals/${key}/end`, { lastMonth });
    await end(other, month).expect(404);
    const ended = await bodyOf<Rental>(end(tenantId, month).expect(200));
    expect(ended.lastMonth).toBe(month);
  });
});

describe('a draft', () => {
  it('counts the paired screens and the rented hardware, with 21% VAT', async () => {
    const { tenantId, owner } = await customer();
    const draft = await draftOf(tenantId);
    expect(draft).toMatchObject({
      status: 'draft',
      number: null,
      subtotalCents: 3200,
      vatCents: 672,
      totalCents: 3872,
      hasProfile: true,
      test: false,
      lines: [
        { kind: 'screens', quantity: 1, unitPriceCents: 1200, vatRate: 21 },
        { kind: 'rental', quantity: 2, unitPriceCents: 1000, vatRate: 21 },
      ],
    });
    const seen = await bodyOf<Page<Invoice>>(owner.get('/billing/invoices').expect(200));
    expect(seen.items).toEqual([]);
    await owner.get(`/billing/invoices/${draft.id}/links`).expect(404);
  });

  it('stays the same until somebody asks to count again', async () => {
    const { tenantId, owner } = await customer();
    const draft = await draftOf(tenantId);
    const { id } = await newPlayer(owner);
    await pairDevice(harness, owner, id);
    expect(await draftOf(tenantId)).toEqual(draft);
    await admin.post(`/platform/invoices/${draft.id}/renew`).expect(204);
    expect(await draftOf(tenantId)).toMatchObject({ id: draft.id, subtotalCents: 4400 });
  });

  it('is made once when several requests arrive together', async () => {
    const { tenantId } = await customer();
    await Promise.all([1, 2, 3].map(() => invoicesOf(tenantId)));
    expect(await invoicesOf(tenantId, false)).toHaveLength(1);
  });

  it('is not made for a customer without a contract, or before the month begins', async () => {
    const tenantId = await harness.createTenant();
    await subscribe(tenantId, (await newPlan()).id, { firstMonth: after(1) }).expect(200);
    expect(await invoicesOf(tenantId)).toEqual([]);
    await admin.post('/platform/invoices/prepare', { month: after(1) }).expect(409);
  });
});

describe('sending', () => {
  it('goes out once, and then the customer can pay and follow it', async () => {
    const { tenantId, owner } = await customer();
    const { id } = await draftOf(tenantId);
    const answers = await Promise.all(
      [1, 2].map(() => admin.post(`/platform/invoices/${id}/send`)),
    );
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
    const mine = provider.requests.filter(({ invoiceId }) => invoiceId === id);
    expect(mine).toMatchObject([
      { tenantId, recipient: { enterpriseNumber: '0403170701' }, lines: [{}, {}] },
    ]);

    const list = () => bodyOf<Page<Invoice>>(owner.get('/billing/invoices').expect(200));
    expect((await list()).items).toMatchObject([{ id, status: 'open', totalCents: 3872 }]);
    const links = await owner.get(`/billing/invoices/${id}/links`).expect(200);
    expect(links.body).toEqual({
      payUrl: 'https://pay.example.test/',
      pdfUrl: 'https://pay.example.test/pdf',
    });

    const atProvider = await provider.get(`invoice_${id}`);
    Object.assign(atProvider, { status: 'paid', paidAt: new Date(), peppolStatus: 'delivered' });
    await sync(20);
    expect((await list()).items).toMatchObject([{ status: 'paid' }]);
    const paid = await owner.get(`/billing/invoices/${id}/links`).expect(200);
    expect(paid.body).toMatchObject({ payUrl: null });

    const actions = await harness.db.auditLog.findMany({
      where: { tenantId, resourceId: id },
      orderBy: { createdAt: 'asc' },
    });
    expect(actions.map(({ action }) => action)).toEqual([
      'invoice.status_changed',
      'invoice.sent',
      'invoice.status_changed',
    ]);
  });

  it('never lets anything change afterwards', async () => {
    const { tenantId } = await customer();
    const { id } = await draftOf(tenantId);
    await send(id);
    await admin.post(`/platform/invoices/${id}/renew`).expect(409);
    await admin.post(`/platform/invoices/${id}/send`).expect(409);
    await expect(
      harness.db.invoiceLine.updateMany({ where: { invoiceId: id }, data: { quantity: 9 } }),
    ).rejects.toThrow();
  });

  it('gives the draft back, with the reason, when the provider refuses', async () => {
    const { tenantId } = await customer();
    const { id } = await draftOf(tenantId);
    provider.next = 'refuse';
    expect(await send(id)).toMatchObject({
      status: 'draft',
      error: 'Mollie 422: unknown e-mail address',
    });
    provider.next = 'accept';
    expect(await send(id)).toMatchObject({ status: 'open', error: null, test: true });
  });

  it('finds out what happened after an answer that never came', async () => {
    const [arrived, lost] = [await customer(), await customer()];
    const [a, b] = [await draftOf(arrived.tenantId), await draftOf(lost.tenantId)];
    provider.next = 'lose';
    expect(await send(a.id)).toMatchObject({ status: 'sending' });
    provider.next = 'fail';
    expect(await send(b.id)).toMatchObject({ status: 'sending' });
    // Not before the first request is certainly over.
    await sync(0);
    expect(await draftOf(b.tenant.id)).toMatchObject({ status: 'sending' });
    await sync(3);
    expect(await draftOf(a.tenant.id)).toMatchObject({
      status: 'open',
      number: expect.any(String) as string,
    });
    expect(await draftOf(b.tenant.id)).toMatchObject({
      status: 'draft',
      error: expect.any(String) as string,
    });
  });

  it('needs billing details and something to pay', async () => {
    const tenantId = await harness.createTenant();
    await rent(tenantId, { unitPriceCents: 0 }).expect(201);
    const free = await draftOf(tenantId);
    expect(free.hasProfile).toBe(false);
    await admin.post(`/platform/invoices/${free.id}/send`).expect(409);
    await rent(tenantId).expect(201);
    await admin.post(`/platform/invoices/${free.id}/renew`).expect(204);
    await admin.post(`/platform/invoices/${free.id}/send`).expect(409);
    await admin.put(`/platform/tenants/${tenantId}/billing-profile`, profile).expect(200);
    expect(await send(free.id)).toMatchObject({ status: 'open' });
  });

  it('in test mode can be undone, and a real invoice cannot', async () => {
    const { tenantId } = await customer();
    const { id } = await draftOf(tenantId);
    await admin.delete(`/platform/invoices/${id}`).expect(409);
    await send(id);
    await admin.delete(`/platform/invoices/${id}`).expect(204);
    const again = await draftOf(tenantId);
    expect(again).toMatchObject({ status: 'draft' });

    await send(again.id);
    await harness.db.invoice.updateMany({ where: { id: again.id }, data: { provider: 'mollie' } });
    await admin.delete(`/platform/invoices/${again.id}`).expect(409);
    // The provider that is set up is in test mode and does not know this one.
    await admin.post(`/platform/invoices/${again.id}/sync`).expect(409);
  });

  it('makes place for a new invoice when the old one was cancelled', async () => {
    const { tenantId } = await customer();
    const { id } = await draftOf(tenantId);
    await send(id);
    Object.assign(await provider.get(`invoice_${id}`), { status: 'cancelled' });
    await admin.post(`/platform/invoices/${id}/sync`).expect(200);
    const all = await invoicesOf(tenantId);
    expect(all.map(({ status }) => status).sort()).toEqual(['cancelled', 'draft']);
  });
});

describe('invoices of another customer', () => {
  it('cannot be seen', async () => {
    const [mine, theirs] = [await customer(), await customer()];
    const { id } = await draftOf(theirs.tenantId);
    await send(id);
    await mine.owner.get(`/billing/invoices/${id}/links`).expect(404);
    const { items } = await bodyOf<Page<Invoice>>(mine.owner.get('/billing/invoices').expect(200));
    expect(items).toEqual([]);
    await mine.owner.inTenant(theirs.tenantId).get('/billing').expect(403);
  });

  it('come in pages, newest first', async () => {
    const { tenantId, owner } = await customer();
    const months = ['2025-01', '2025-02', '2025-03'];
    for (const past of months) {
      const amounts = { subtotalCents: 1, vatCents: 0, totalCents: 1 };
      await harness.db.invoice.create({
        data: {
          ...{ tenantId, month: toDate(past), status: 'paid', ...amounts },
          ...{ provider: 'mollie', providerId: randomUUID(), recipient: profile },
          sendingAt: new Date(),
        },
      });
    }
    const page = (query: string) =>
      bodyOf<Page<Invoice>>(owner.get(`/billing/invoices?limit=2${query}`).expect(200));
    const first = await page('');
    expect(first.items.map((one) => one.month)).toEqual(['2025-03', '2025-02']);
    const second = await page(`&cursor=${first.nextCursor}`);
    expect(second.items.map((one) => one.month)).toEqual(['2025-01']);
    expect(second.nextCursor).toBeNull();
  });
});

describe('the status of a customer', () => {
  it('keeps members out while suspended, and lets them in again', async () => {
    const tenantId = await harness.createTenant();
    const owner = await harness.member(tenantId, 'owner');
    const set = (status: string, reason = 'Factuur niet betaald') =>
      admin.put(`/platform/tenants/${tenantId}/status`, { status, reason });
    await set('suspended').expect(200);
    await owner.get('/billing').expect(403);
    await set('suspended', '').expect(400);
    await set('active', 'Alles is betaald').expect(200);
    await owner.get('/billing').expect(200);
    const logged = await harness.db.auditLog.findMany({
      where: { tenantId, action: 'tenant.status_changed' },
    });
    expect(logged).toHaveLength(2);
  });
});

describe('storage', () => {
  it('is limited by the plan, also for uploads that start together', async () => {
    const tenantId = await harness.createTenant();
    const owner = await harness.member(tenantId, 'owner');
    const { id } = await newPlan({ storageGb: 1 });
    await subscribe(tenantId, id).expect(200);
    const video = { name: 'Film', mimeType: 'video/mp4', sizeBytes: 600 * 1024 ** 2 };
    const answers = await Promise.all([1, 2, 3].map(() => owner.post('/media', video)));
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409, 409]);
    const full = answers.find(({ status }) => status === 409)?.body as { error: { code: string } };
    expect(full.error.code).toBe('STORAGE_FULL');

    const made = answers.find(({ status }) => status === 201)?.body as MediaUpload;
    await owner.delete(`/media/${made.media.id}`).expect(204);
    await owner.post('/media', video).expect(201);
    const { storage } = await bodyOf<BillingOverview>(owner.get('/billing').expect(200));
    expect(storage).toEqual({ usedBytes: 600 * 1024 ** 2, limitBytes: 1024 ** 3 });
  });
});
