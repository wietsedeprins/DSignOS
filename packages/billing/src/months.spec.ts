import { describe, expect, it } from 'vitest';
import { monthAt, monthBefore, monthName } from './months.js';

describe('months', () => {
  it('begin at midnight in Belgium, not in UTC', () => {
    expect(monthAt(new Date('2026-12-31T22:59:59Z'))).toBe('2026-12');
    expect(monthAt(new Date('2026-12-31T23:00:00Z'))).toBe('2027-01');
    expect(monthAt(new Date('2027-06-30T22:00:00Z'))).toBe('2027-07');
  });

  it('go back over a new year', () => {
    expect(monthBefore('2027-01')).toBe('2026-12');
    expect(monthBefore('2027-03')).toBe('2027-02');
  });

  it('have a name in Dutch', () => {
    expect(monthName('2027-01')).toBe('januari 2027');
  });
});
