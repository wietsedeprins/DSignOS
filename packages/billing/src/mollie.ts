import type { InvoiceStatus, PeppolStatus } from '@dsignos/contracts';
import { z } from 'zod';
import {
  type InvoiceProvider,
  type InvoiceRequest,
  type MandateRequest,
  type ProviderInvoice,
  type ProviderMandate,
  type ProviderMandateIds,
  ProviderRefusal,
} from './provider.js';

const TIMEOUT_MS = 20_000;
const PAGE = 250;
/** The smallest amount that Bancontact takes. */
const FIRST_PAYMENT = '0.02';

const amountSchema = z.object({
  currency: z.literal('EUR'),
  value: z.string().regex(/^\d+\.\d{2}$/),
});
const linkSchema = z.object({ href: z.url({ protocol: /^https$/ }) }).nullish();

/** Only what DSignOS uses. Mollie may add fields and statuses at any time. */
const salesInvoiceSchema = z.object({
  id: z.string(),
  status: z.string(),
  eInvoiceStatus: z.string().nullish(),
  invoiceNumber: z.string().nullish(),
  metadata: z.record(z.string(), z.unknown()).nullish(),
  subtotalAmount: amountSchema.nullish(),
  totalVatAmount: amountSchema.nullish(),
  totalAmount: amountSchema.nullish(),
  createdAt: z.string().nullish(),
  issuedAt: z.string().nullish(),
  paidAt: z.string().nullish(),
  dueAt: z.string().nullish(),
  mandateId: z.string().nullish(),
  _links: z.object({ invoicePayment: linkSchema, pdfLink: linkSchema }).partial().nullish(),
});
type SalesInvoice = z.infer<typeof salesInvoiceSchema>;

// Strict about where the invoices are: missing one here would mean invoicing a customer twice.
const listSchema = z.object({
  _embedded: z.object({ invoices: z.array(salesInvoiceSchema) }),
  _links: z.object({ next: linkSchema }).partial(),
});
const emptyListSchema = z.object({ count: z.literal(0) });

const idSchema = z.object({ id: z.string() });
const paymentSchema = z.object({
  id: z.string(),
  status: z.string(),
  mandateId: z.string().nullish(),
  _links: z.object({ checkout: linkSchema }).partial().nullish(),
});
const mandateSchema = z.object({
  id: z.string(),
  status: z.string(),
  method: z.string(),
  details: z
    .object({ consumerAccount: z.string().nullish(), cardNumber: z.string().nullish() })
    .nullish(),
});

/** The methods with which Mollie collects an invoice. */
const COLLECTS = ['directdebit', 'creditcard'];
const ENDED: ProviderMandate = {
  ...{ status: 'ended', mandateId: null, method: null, accountHint: null, checkoutUrl: null },
};

const errorSchema = z.object({ detail: z.string(), field: z.string().optional() });

const STATUSES: Record<string, ProviderInvoice['status']> = {
  issuing: 'open',
  issued: 'open',
  'pending-payment': 'pending',
  paid: 'paid',
  overdue: 'overdue',
  'payment-reversed': 'reversed',
  cancelled: 'cancelled',
  canceled: 'cancelled',
  expired: 'overdue',
  failed: 'failed',
} satisfies Record<string, InvoiceStatus>;

const PEPPOL: Record<string, PeppolStatus> = {
  issuing: 'pending',
  issued: 'delivered',
  failed: 'failed',
};

/**
 * The Sales Invoices API of Mollie. Mollie numbers the invoice, makes the PDF, mails it, delivers it
 * through Peppol and takes the payment.
 */
export class MollieProvider implements InvoiceProvider {
  readonly name = 'mollie';
  readonly mode: 'test' | 'live';

  constructor(
    private readonly apiKey: string,
    private readonly baseUrl = 'https://api.mollie.com',
  ) {
    this.mode = apiKey.startsWith('live_') ? 'live' : 'test';
  }

  async create(request: InvoiceRequest): Promise<ProviderInvoice> {
    const { recipient, mandate } = request;
    const body = {
      // With a mandate, "paid" means: issue it, and collect the money right away. It is only paid once
      // that has succeeded. If not, the customer can still pay by hand.
      ...(mandate ? { status: 'paid', ...mandate } : { status: 'issued' }),
      vatMode: 'exclusive',
      paymentTerm: '14 days',
      metadata: { invoiceId: request.invoiceId },
      emailDetails: { subject: request.subject, body: request.text },
      recipientIdentifier: request.tenantId,
      recipient: {
        type: 'business',
        organizationName: recipient.legalName,
        organizationNumber: recipient.enterpriseNumber,
        ...(recipient.vatLiable && { vatNumber: `BE${recipient.enterpriseNumber}` }),
        email: recipient.email,
        streetAndNumber: recipient.street,
        postalCode: recipient.postalCode,
        city: recipient.city,
        country: recipient.country,
        locale: 'nl_BE',
      },
      lines: request.lines.map((line) => ({
        description: line.description,
        quantity: line.quantity,
        vatRate: line.vatRate.toFixed(2),
        unitPrice: { currency: 'EUR', value: (line.unitPriceCents / 100).toFixed(2) },
      })),
      // Companies in Belgium must send each other invoices this way since 2026.
      isEInvoice: recipient.vatLiable,
    };
    // No Idempotency-Key: Mollie would repeat a refusal after the cause was fixed. Nothing here sends
    // twice by itself, and `find` settles what became of a request without an answer.
    const answer = await this.call('/v2/sales-invoices', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return toInvoice(salesInvoiceSchema.parse(answer));
  }

  async get(providerId: string): Promise<ProviderInvoice> {
    const answer = await this.call(`/v2/sales-invoices/${encodeURIComponent(providerId)}`);
    return toInvoice(salesInvoiceSchema.parse(answer));
  }

  /** Mollie lists the newest first, so this stops at the first one that is older than `since`. */
  async find(invoiceId: string, since: Date): Promise<ProviderInvoice | null> {
    let path = `/v2/sales-invoices?limit=${PAGE}`;
    for (;;) {
      const answer = await this.call(path);
      if (emptyListSchema.safeParse(answer).success) return null;
      const page = listSchema.parse(answer);
      const { invoices } = page._embedded;
      const found = invoices.find(({ metadata }) => metadata?.invoiceId === invoiceId);
      if (found) return toInvoice(found);
      const oldest = invoices.at(-1)?.createdAt;
      const next = page._links.next;
      if (!next || !oldest || Date.parse(oldest) < since.getTime()) return null;
      // Only the path, so that the key never goes to an address that came from outside.
      const { pathname, search } = new URL(next.href);
      path = pathname + search;
    }
  }

  async startMandate(request: MandateRequest) {
    const { tenantId, name, email, returnUrl } = request;
    const post = (path: string, body: object) =>
      this.call(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const customerId =
      request.customerId ??
      idSchema.parse(
        await post('/v2/customers', { name, email, locale: 'nl_BE', metadata: { tenantId } }),
      ).id;
    const payment = paymentSchema.parse(
      await post('/v2/payments', {
        amount: { currency: 'EUR', value: FIRST_PAYMENT },
        description: 'DSignOS: automatisch betalen',
        sequenceType: 'first',
        customerId,
        redirectUrl: returnUrl,
        locale: 'nl_BE',
      }),
    );
    const checkoutUrl = payment._links?.checkout?.href;
    if (!checkoutUrl) throw new Error('Mollie gave no address for the first payment');
    return { customerId, paymentId: payment.id, checkoutUrl };
  }

  async getMandate(ids: {
    customerId: string;
    paymentId: string;
    mandateId: string | null;
  }): Promise<ProviderMandate> {
    let { mandateId } = ids;
    if (!mandateId) {
      const payment = paymentSchema.parse(
        await this.call(`/v2/payments/${encodeURIComponent(ids.paymentId)}`),
      );
      if (['failed', 'canceled', 'expired'].includes(payment.status)) return ENDED;
      mandateId = payment.status === 'paid' ? (payment.mandateId ?? null) : null;
      if (!mandateId) {
        return { ...ENDED, status: 'pending', checkoutUrl: payment._links?.checkout?.href ?? null };
      }
    }
    try {
      const answer = await this.call(mandatePath({ customerId: ids.customerId, mandateId }));
      const { id, status, method, details } = mandateSchema.parse(answer);
      if (status === 'invalid' || !COLLECTS.includes(method))
        return { ...ENDED, mandateId, method };
      return {
        status: status === 'valid' ? 'active' : 'pending',
        mandateId: id,
        method,
        accountHint: (details?.consumerAccount ?? details?.cardNumber)?.slice(-4) ?? null,
        checkoutUrl: null,
      };
    } catch (error) {
      if (error instanceof ProviderRefusal && error.gone) return { ...ENDED, mandateId };
      throw error;
    }
  }

  async revokeMandate(ids: ProviderMandateIds): Promise<void> {
    try {
      await this.call(mandatePath(ids), { method: 'DELETE' });
    } catch (error) {
      if (!(error instanceof ProviderRefusal && error.gone)) throw error;
    }
  }

  private async call(path: string, init: RequestInit = {}): Promise<unknown> {
    const response = await fetch(new URL(path, this.baseUrl), {
      ...init,
      headers: { ...init.headers, Accept: 'application/hal+json', Authorization: this.bearer },
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 204) return null;
    if (response.ok) return response.json();
    const problem = errorSchema.safeParse(await response.json().catch(() => null));
    const where = problem.data?.field ? ` (${problem.data.field})` : '';
    const text = `Mollie ${response.status}: ${problem.data?.detail ?? 'no explanation'}${where}`;
    const refused = response.status < 500 && response.status !== 408;
    const gone = response.status === 404 || response.status === 410;
    throw refused ? new ProviderRefusal(text, gone) : new Error(text);
  }

  private get bearer(): string {
    return `Bearer ${this.apiKey}`;
  }
}

const mandatePath = ({ customerId, mandateId }: ProviderMandateIds): string =>
  `/v2/customers/${encodeURIComponent(customerId)}/mandates/${encodeURIComponent(mandateId)}`;

function toInvoice(answer: SalesInvoice): ProviderInvoice {
  const status = STATUSES[answer.status];
  if (!status) throw new Error(`Mollie gave an unknown status: ${answer.status}`);
  const { subtotalAmount, totalVatAmount, totalAmount } = answer;
  const date = (value: string | null | undefined) => (value ? new Date(value) : null);
  return {
    providerId: answer.id,
    // Nobody has to pay an invoice by hand while its collection is about to start.
    status: answer.status === 'issuing' && answer.mandateId ? 'pending' : status,
    number: answer.invoiceNumber ?? null,
    totals:
      subtotalAmount && totalVatAmount && totalAmount
        ? {
            subtotalCents: toCents(subtotalAmount.value),
            vatCents: toCents(totalVatAmount.value),
            totalCents: toCents(totalAmount.value),
          }
        : null,
    peppolStatus: PEPPOL[answer.eInvoiceStatus ?? ''] ?? null,
    issuedAt: date(answer.issuedAt),
    dueAt: date(answer.dueAt),
    paidAt: date(answer.paidAt),
    payUrl: answer._links?.invoicePayment?.href ?? null,
    pdfUrl: answer._links?.pdfLink?.href ?? null,
  };
}

const toCents = (value: string): number => Number(value.replace('.', ''));
