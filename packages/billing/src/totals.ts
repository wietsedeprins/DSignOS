import type { InvoiceLine } from '@dsignos/contracts';

export interface Totals {
  subtotalCents: number;
  vatCents: number;
  totalCents: number;
}

/** VAT is rounded once per rate over all lines, not per line. */
export function totalsOf(
  lines: readonly Pick<InvoiceLine, 'quantity' | 'unitPriceCents' | 'vatRate'>[],
): Totals {
  const perRate = new Map<number, number>();
  for (const { quantity, unitPriceCents, vatRate } of lines) {
    perRate.set(vatRate, (perRate.get(vatRate) ?? 0) + quantity * unitPriceCents);
  }
  let subtotalCents = 0;
  let vatCents = 0;
  for (const [rate, amount] of perRate) {
    subtotalCents += amount;
    vatCents += Math.round((amount * rate) / 100);
  }
  return { subtotalCents, vatCents, totalCents: subtotalCents + vatCents };
}
