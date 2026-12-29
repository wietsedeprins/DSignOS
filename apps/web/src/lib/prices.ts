import type { Price } from '@dsignos/contracts';

const AMOUNT = String.raw`\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?`;
const ONLY_AMOUNT = new RegExp(String.raw`^€?\s*(${AMOUNT})\s*€?$`);
/** A label, and then an amount: `25 cl 3,00` or `Groot: € 5`. */
const LABELLED = new RegExp(String.raw`^(.*[^\s:€])[\s:]*[\s:€]\s*(${AMOUNT})\s*€?$`);

/** Cents, from what somebody in Belgium types: `3,5`, `€ 3.50` or `1.250,00`. Null for no amount. */
export function parseAmount(text: string): number | null {
  const amount = ONLY_AMOUNT.exec(text.trim())?.[1];
  if (amount === undefined) return null;
  const isGrouped = /^\d{1,3}(\.\d{3})+(,|$)/.test(amount);
  const plain = (isGrouped ? amount.replaceAll('.', '') : amount).replace(',', '.');
  return Math.round(Number(plain) * 100);
}

/** `3,50` or `25 cl 3,00 | 50 cl 5,50`, also with `;`. Null when a part of it is no price. */
export function parsePrices(text: string): Price[] | null {
  const prices = text
    .split(/[|;\n]/)
    .filter((part) => part.trim() !== '')
    .map((part) => {
      const only = parseAmount(part);
      if (only !== null) return { label: '', cents: only };
      const [, label = '', amount = ''] = LABELLED.exec(part.trim()) ?? [];
      const cents = parseAmount(amount);
      return cents === null ? null : { label: label.trim(), cents };
    });
  return prices.every((price) => price !== null) ? prices : null;
}

/** `3,50`, to edit. */
export const amountText = (cents: number): string => (cents / 100).toFixed(2).replace('.', ',');

const euro = new Intl.NumberFormat('nl-BE', { style: 'currency', currency: 'EUR' });
export const euroText = (cents: number): string => euro.format(cents / 100);

/** `€ 3,50` or `25 cl € 3,00, 50 cl € 5,50`. */
export const pricesText = (prices: Price[]): string =>
  prices.map(({ label, cents }) => `${label} ${euroText(cents)}`.trim()).join(', ');
