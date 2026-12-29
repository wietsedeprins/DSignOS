import { z } from 'zod';
import { MollieProvider } from './mollie.js';
import type { InvoiceProvider } from './provider.js';

/** Settings of a service that talks to the payment provider. */
export const billingEnvSchema = z.object({
  /** Starts with test_ or live_. Empty: drafts are made, and nothing can be sent. */
  MOLLIE_API_KEY: z
    .literal('')
    .or(z.string().regex(/^(test|live)_\w{20,}$/))
    .optional(),
});
export type BillingEnv = z.infer<typeof billingEnvSchema>;

/** The only place that knows which payment provider there is. */
export function createInvoiceProvider(env: BillingEnv): InvoiceProvider | null {
  return env.MOLLIE_API_KEY ? new MollieProvider(env.MOLLIE_API_KEY) : null;
}

export const INVOICE_PROVIDER = Symbol('INVOICE_PROVIDER');
