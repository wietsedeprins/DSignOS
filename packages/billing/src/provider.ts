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
}

/** The provider understood the request and said no. */
export class ProviderRefusal extends Error {}
