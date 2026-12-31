import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MollieProvider } from './mollie.js';
import { type InvoiceRequest, ProviderRefusal } from './provider.js';

const request: InvoiceRequest = {
  invoiceId: '0b2f3f9e-6b0c-4d7c-9f43-6d1c6f7a0c11',
  tenantId: 'c0e6f9a4-20f2-4a0a-8a2a-0c4a5b9d1a22',
  recipient: {
    legalName: 'Voorbeeld BV',
    enterpriseNumber: '0403170701',
    vatLiable: true,
    email: 'boekhouding@example.test',
    street: 'Markt 1',
    postalCode: '9000',
    city: 'Gent',
    country: 'BE',
  },
  lines: [
    { kind: 'screens', description: 'Per scherm', quantity: 3, unitPriceCents: 1505, vatRate: 21 },
  ],
  subject: 'Je factuur',
  text: 'Beste',
  mandate: null,
};

const invoice = (changes: object = {}) => ({
  id: 'invoice_1',
  status: 'issued',
  eInvoiceStatus: 'issuing',
  invoiceNumber: '2027-0001',
  metadata: { invoiceId: request.invoiceId },
  subtotalAmount: { currency: 'EUR', value: '45.15' },
  totalVatAmount: { currency: 'EUR', value: '9.48' },
  totalAmount: { currency: 'EUR', value: '54.63' },
  createdAt: '2027-01-02T10:00:00+00:00',
  issuedAt: '2027-01-02T10:00:00+00:00',
  dueAt: '2027-01-16T10:00:00+00:00',
  _links: {
    invoicePayment: { href: 'https://pay.example.test/1', type: 'text/html' },
    pdfLink: { href: 'https://pay.example.test/1.pdf', type: 'application/pdf' },
  },
  ...changes,
});

interface Seen {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: unknown;
}

let server: Server;
let provider: MollieProvider;
let seen: Seen[];
let answers: { status: number; body: unknown }[];

const answer = (body: unknown, status = 200) => answers.push({ status, body });

beforeEach(async () => {
  seen = [];
  answers = [];
  server = createServer((incoming, response) => {
    const chunks: Buffer[] = [];
    incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
    incoming.on('end', () => {
      const text = Buffer.concat(chunks).toString();
      const { method = '', url = '', headers } = incoming;
      seen.push({ method, url, headers, body: text ? (JSON.parse(text) as unknown) : null });
      const { status, body } = answers.shift() ?? { status: 500, body: null };
      response.writeHead(status, { 'Content-Type': 'application/hal+json' });
      response.end(typeof body === 'string' ? body : JSON.stringify(body));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  provider = new MollieProvider('test_abcdefghijklmnopqrstuvwxyz', `http://127.0.0.1:${port}`);
});
afterEach(() => new Promise((done) => server.close(done)));

describe('Mollie', () => {
  it('gets an invoice for Peppol, with prices without VAT', async () => {
    answer(invoice(), 201);
    const made = await provider.create(request);
    expect(made).toEqual({
      providerId: 'invoice_1',
      status: 'open',
      number: '2027-0001',
      totals: { subtotalCents: 4515, vatCents: 948, totalCents: 5463 },
      peppolStatus: 'pending',
      issuedAt: new Date('2027-01-02T10:00:00Z'),
      dueAt: new Date('2027-01-16T10:00:00Z'),
      paidAt: null,
      payUrl: 'https://pay.example.test/1',
      pdfUrl: 'https://pay.example.test/1.pdf',
    });
    const [call] = seen;
    expect(call).toMatchObject({ method: 'POST', url: '/v2/sales-invoices' });
    expect(call?.headers.authorization).toBe('Bearer test_abcdefghijklmnopqrstuvwxyz');
    expect(call?.body).toMatchObject({
      status: 'issued',
      vatMode: 'exclusive',
      isEInvoice: true,
      metadata: { invoiceId: request.invoiceId },
      recipient: { type: 'business', vatNumber: 'BE0403170701', country: 'BE' },
      lines: [{ quantity: 3, vatRate: '21.00', unitPrice: { currency: 'EUR', value: '15.05' } }],
    });
  });

  it('sends no VAT number and no e-invoice for who is not liable to VAT', async () => {
    answer(invoice(), 201);
    await provider.create({ ...request, recipient: { ...request.recipient, vatLiable: false } });
    expect(seen[0]?.body).toMatchObject({ isEInvoice: false });
    expect(seen[0]?.body).not.toHaveProperty('recipient.vatNumber');
  });

  it('tells a refusal, with its reason, from an unclear answer', async () => {
    answer({ status: 422, detail: 'The email is invalid', field: 'recipient.email' }, 422);
    const refused = provider.create(request);
    await expect(refused).rejects.toBeInstanceOf(ProviderRefusal);
    await expect(refused).rejects.toThrow('Mollie 422: The email is invalid (recipient.email)');

    for (const status of [500, 503, 408]) {
      answer('<html>', status);
      const unclear = provider.create(request);
      await expect(unclear).rejects.not.toBeInstanceOf(ProviderRefusal);
      await expect(unclear).rejects.toThrow(`Mollie ${status}`);
    }
    // Made, but with an answer that cannot be read: certainly not a refusal.
    answer({ id: 'invoice_1' }, 201);
    await expect(provider.create(request)).rejects.not.toBeInstanceOf(ProviderRefusal);
  });

  it('refuses a status that it does not know', async () => {
    answer(invoice({ status: 'something-new' }));
    await expect(provider.get('invoice_1')).rejects.toThrow('unknown status: something-new');
  });

  it('finds an invoice back on a later page, and sends the key only to Mollie', async () => {
    const other = invoice({ id: 'invoice_2', metadata: null });
    const next = { href: 'https://elsewhere.example.test/v2/sales-invoices?from=invoice_1' };
    answer({ count: 1, _embedded: { invoices: [other] }, _links: { next } });
    answer({ count: 1, _embedded: { invoices: [invoice()] }, _links: { next: null } });
    const found = await provider.find(request.invoiceId, new Date('2027-01-01T00:00:00Z'));
    expect(found?.providerId).toBe('invoice_1');
    expect(seen[1]?.url).toBe('/v2/sales-invoices?from=invoice_1');
  });

  it('stops looking at invoices from before, and accepts an empty list', async () => {
    const old = invoice({ metadata: null, createdAt: '2026-11-01T00:00:00+00:00' });
    const next = { href: 'https://api.mollie.com/v2/sales-invoices?from=x' };
    const since = new Date('2027-01-01T00:00:00Z');
    answer({ count: 1, _embedded: { invoices: [old] }, _links: { next } });
    expect(await provider.find(request.invoiceId, since)).toBeNull();
    answer({ count: 0, _embedded: {} });
    expect(await provider.find(request.invoiceId, since)).toBeNull();
    expect(seen).toHaveLength(2);
  });

  it('does not take a list that it cannot read for an empty one', async () => {
    answer({ count: 1, _embedded: { something_else: [invoice()] }, _links: {} });
    await expect(provider.find(request.invoiceId, new Date(0))).rejects.toThrow();
  });

  it('collects an invoice with a mandate, which nobody has to pay by hand in the meantime', async () => {
    const mandate = { customerId: 'cst_1', mandateId: 'mdt_1' };
    answer(invoice({ status: 'issuing', ...mandate }), 201);
    expect(await provider.create({ ...request, mandate })).toMatchObject({ status: 'pending' });
    expect(seen[0]?.body).toMatchObject({ status: 'paid', ...mandate, isEInvoice: true });
    // Collecting failed: Mollie makes it an ordinary invoice.
    answer(invoice({ status: 'issued', ...mandate }));
    expect(await provider.get('invoice_1')).toMatchObject({ status: 'open' });
  });
});

describe('a mandate', () => {
  const links = { checkout: { href: 'https://pay.example.test/first' } };
  const ids = { customerId: 'cst_1', paymentId: 'tr_1', mandateId: null };
  const ask = {
    ...{ tenantId: request.tenantId, name: 'Voorbeeld BV', email: 'a@example.test' },
    returnUrl: 'https://app.example.test/klaar',
  };

  it('starts with a customer and a very small first payment', async () => {
    answer({ id: 'cst_1' }, 201);
    answer({ id: 'tr_1', status: 'open', _links: links }, 201);
    expect(await provider.startMandate({ ...ask, customerId: null })).toEqual({
      ...{ customerId: 'cst_1', paymentId: 'tr_1' },
      checkoutUrl: 'https://pay.example.test/first',
    });
    expect(seen.map(({ url }) => url)).toEqual(['/v2/customers', '/v2/payments']);
    expect(seen[1]?.body).toMatchObject({
      ...{ sequenceType: 'first', customerId: 'cst_1', redirectUrl: ask.returnUrl },
      amount: { currency: 'EUR', value: '0.02' },
    });
    // The next time, the customer is known.
    answer({ id: 'tr_2', status: 'open', _links: links }, 201);
    await provider.startMandate({ ...ask, customerId: 'cst_1' });
    expect(seen[2]?.url).toBe('/v2/payments');
  });

  it('is pending until the payment has succeeded, and keeps only the end of the account', async () => {
    answer({ id: 'tr_1', status: 'open', _links: links });
    expect(await provider.getMandate(ids)).toMatchObject({
      ...{ status: 'pending', mandateId: null, checkoutUrl: 'https://pay.example.test/first' },
    });
    answer({ id: 'tr_1', status: 'paid', mandateId: 'mdt_1' });
    const details = { consumerName: 'A', consumerAccount: 'BE68539007547034' };
    answer({ id: 'mdt_1', status: 'valid', method: 'directdebit', details });
    expect(await provider.getMandate(ids)).toEqual({
      ...{ status: 'active', mandateId: 'mdt_1', method: 'directdebit', accountHint: '7034' },
      checkoutUrl: null,
    });
    expect(seen[2]?.url).toBe('/v2/customers/cst_1/mandates/mdt_1');
  });

  it('has ended when the payment failed, or when the bank or Mollie took it away', async () => {
    for (const status of ['failed', 'canceled', 'expired']) {
      answer({ id: 'tr_1', status });
      expect(await provider.getMandate(ids)).toMatchObject({ status: 'ended' });
    }
    const known = { ...ids, mandateId: 'mdt_1' };
    answer({ id: 'mdt_1', status: 'invalid', method: 'directdebit' });
    expect(await provider.getMandate(known)).toMatchObject({ status: 'ended' });
    answer({ id: 'mdt_1', status: 'valid', method: 'paypal' });
    expect(await provider.getMandate(known)).toMatchObject({ status: 'ended' });
    for (const status of [404, 410]) {
      answer({ status, detail: 'Gone' }, status);
      expect(await provider.getMandate(known)).toMatchObject({ status: 'ended' });
    }
    // Mollie being down says nothing about it.
    answer(null, 503);
    await expect(provider.getMandate(known)).rejects.toThrow('503');
  });

  it('can be taken back, also twice', async () => {
    answer('', 204);
    answer({ status: 410, detail: 'Gone' }, 410);
    const mandate = { customerId: 'cst_1', mandateId: 'mdt_1' };
    await provider.revokeMandate(mandate);
    await provider.revokeMandate(mandate);
    expect(seen[0]).toMatchObject({ method: 'DELETE', url: '/v2/customers/cst_1/mandates/mdt_1' });
    answer(null, 500);
    await expect(provider.revokeMandate(mandate)).rejects.toThrow('500');
  });
});
