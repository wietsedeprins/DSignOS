import type { BillingProfile, InvoiceLine, InvoiceStatus, PeppolStatus } from '@dsignos/contracts';
import type { Totals } from './totals.js';

export interface InvoiceRequest {
  /** Our own id. The provider keeps it, so that an invoice can be found back. */
  invoiceId: string;
  tenantId: string;
  recipient: BillingProfile;
  lines: readonly InvoiceLine[];
  subject: string;
  text: string;
  /** Collects the invoice at once. Without it, the customer pays by hand. */
  mandate: ProviderMandateIds | null;
}

export interface ProviderMandateIds {
  customerId: string;
  mandateId: string;
}

export interface MandateRequest {
  tenantId: string;
  name: string;
  email: string;
  /** Where the customer comes back after the first payment. */
  returnUrl: string;
  /** The customer at the provider, when it is known there already. */
  customerId: string | null;
}

export interface ProviderMandate {
  status: 'pending' | 'active' | 'ended';
  mandateId: string | null;
  method: string | null;
  /** At most the last four characters. */
  accountHint: string | null;
  /** Null when there is nothing left to do for the customer. */
  checkoutUrl: string | null;
}

/** An invoice as the provider sees it, which is the truth from the moment that it was sent. */
export interface ProviderInvoice {
  providerId: string;
  status: Exclude<InvoiceStatus, 'draft' | 'sending'>;
  number: string | null;
  /** Null when the provider does not say, as while it is still working on the invoice. */
  totals: Totals | null;
  peppolStatus: PeppolStatus | null;
  issuedAt: Date | null;
  dueAt: Date | null;
  paidAt: Date | null;
  payUrl: string | null;
  pdfUrl: string | null;
}

/**
 * Makes the legal invoice, delivers it and collects the money. The rest of DSignOS knows nothing
 * about who does that.
 */
export interface InvoiceProvider {
  readonly name: string;
  readonly mode: 'test' | 'live';
  /** Throws ProviderRefusal when nothing was made. After any other error that is unknown. */
  create(request: InvoiceRequest): Promise<ProviderInvoice>;
  get(providerId: string): Promise<ProviderInvoice>;
  /** The invoice that was made for our id, if there is one. */
  find(invoiceId: string, since: Date): Promise<ProviderInvoice | null>;
  /** Asks for a very small payment. The bank turns that into permission for the next ones. */
  startMandate(
    request: MandateRequest,
  ): Promise<{ customerId: string; paymentId: string; checkoutUrl: string }>;
  getMandate(ids: {
    customerId: string;
    paymentId: string;
    mandateId: string | null;
  }): Promise<ProviderMandate>;
  /** Also succeeds when it was gone already. */
  revokeMandate(ids: ProviderMandateIds): Promise<void>;
}

/** The provider understood the request and said no. */
export class ProviderRefusal extends Error {
  constructor(
    message: string,
    /** It does not exist, or not any more. */
    readonly gone = false,
  ) {
    super(message);
  }
}

/** Test and live are apart, because Mollie keeps them apart too. */
export const providerKey = (provider: InvoiceProvider): string =>
  provider.mode === 'live' ? provider.name : `${provider.name}-test`;
