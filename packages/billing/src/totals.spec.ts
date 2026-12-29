import { isEnterpriseNumber } from '@dsignos/contracts';
import { describe, expect, it } from 'vitest';
import { totalsOf } from './totals.js';

const line = (quantity: number, unitPriceCents: number, vatRate = 21) => ({
  quantity,
  unitPriceCents,
  vatRate,
});

describe('totals', () => {
  it('add VAT to the sum of the lines', () => {
    expect(totalsOf([line(3, 1500), line(2, 1000)])).toEqual({
      subtotalCents: 6500,
      vatCents: 1365,
      totalCents: 7865,
    });
    expect(totalsOf([])).toEqual({ subtotalCents: 0, vatCents: 0, totalCents: 0 });
  });

  it('round VAT once per rate and not per line', () => {
    // Per line this would be 0.42, and so 0 each.
    expect(totalsOf([line(1, 2), line(1, 2), line(1, 2)]).vatCents).toBe(1);
    expect(totalsOf([line(1, 100, 21), line(1, 100, 6)]).vatCents).toBe(27);
  });
});

describe('an enterprise number', () => {
  it.each(['0403170701', '0202239951'])('%s has the right check digits', (digits) => {
    expect(isEnterpriseNumber(digits)).toBe(true);
  });

  it.each(['0403170702', '403170701', '2403170701', '040317070a', ''])('%s is wrong', (digits) => {
    expect(isEnterpriseNumber(digits)).toBe(false);
  });
});
