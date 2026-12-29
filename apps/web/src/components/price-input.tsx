import { field } from './api-form';

/** An amount in euro, without VAT. */
export function PriceInput({ name, cents }: { name: string; cents?: number }) {
  return (
    <input
      name={name}
      type="number"
      min={0}
      max={100_000}
      step={0.01}
      inputMode="decimal"
      defaultValue={cents === undefined ? undefined : (cents / 100).toFixed(2)}
      required
    />
  );
}

export const centsFrom = (data: FormData, name: string): number =>
  Math.round(Number(field(data, name)) * 100);
