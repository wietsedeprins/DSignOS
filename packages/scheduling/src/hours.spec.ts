import { describe, expect, it } from 'vitest';
import { belgianHolidays, type Hours, isOpenAt, nextChange, openSpans } from './hours.js';
import { toInstant } from './local-time.js';

const ZONE = 'Europe/Brussels';
const at = (local: string) => toInstant(local, ZONE);

/** Closed on Monday, with a pause on weekdays and late on Friday and Saturday. */
const CAFE: Hours = {
  week: [
    { weekdays: [2, 3, 4], startTime: '11:00', endTime: '14:00' },
    { weekdays: [2, 3, 4], startTime: '17:00', endTime: '23:00' },
    { weekdays: [5, 6], startTime: '11:00', endTime: '02:00' },
    { weekdays: [7], startTime: '11:00', endTime: '20:00' },
  ],
  holidays: 'usual',
  exceptions: [],
};
const isOpen = (local: string, changes: Partial<Hours> = {}) =>
  isOpenAt({ ...CAFE, ...changes }, ZONE, at(local));

describe('belgianHolidays', () => {
  it('knows the days that move with Easter', () => {
    const dates = (year: number) => belgianHolidays(year).map(({ date }) => date);
    expect(dates(2027)).toEqual(
      expect.arrayContaining(['2027-03-29', '2027-05-06', '2027-05-17', '2027-07-21']),
    );
    expect(dates(2024)).toEqual(expect.arrayContaining(['2024-04-01', '2024-05-09', '2024-05-20']));
    // The latest Easter that there can be.
    expect(dates(2038)).toContain('2038-04-26');
    expect(dates(2027)).toHaveLength(10);
  });
});

describe('opening hours', () => {
  it('follow the week, also past midnight and with a pause', () => {
    // January 5, 2027 is a Tuesday.
    expect(isOpen('2027-01-05T10:59')).toBe(false);
    expect(isOpen('2027-01-05T11:00')).toBe(true);
    expect(isOpen('2027-01-05T14:00')).toBe(false);
    expect(isOpen('2027-01-05T22:59')).toBe(true);
    expect(isOpen('2027-01-09T01:59')).toBe(true);
    expect(isOpen('2027-01-09T02:00')).toBe(false);
    expect(isOpen('2027-01-04T12:00')).toBe(false);
  });

  it('close on a holiday only when asked, and an exception goes first', () => {
    // Christmas 2026 is a Friday. Its evening goes on until Saturday.
    expect(isOpen('2026-12-25T12:00')).toBe(true);
    expect(isOpen('2026-12-25T12:00', { holidays: 'closed' })).toBe(false);
    expect(isOpen('2026-12-26T01:00', { holidays: 'closed' })).toBe(false);
    const evening = [{ startTime: '18:00', endTime: '22:00' }];
    const exceptions = [
      { firstDate: '2026-12-20', lastDate: '2027-01-03', periods: [] },
      { firstDate: '2026-12-25', lastDate: '2026-12-25', periods: evening },
    ];
    const changes = { holidays: 'closed' as const, exceptions };
    expect(isOpen('2026-12-25T19:00', changes)).toBe(true);
    expect(isOpen('2026-12-26T19:00', changes)).toBe(false);
    // What began on the evening before the vacation still ends at its own time.
    expect(isOpen('2026-12-20T01:00', changes)).toBe(true);
  });

  it('are one span when they touch or overlap', () => {
    const whole = { startTime: '00:00', endTime: '00:00' };
    const always: Hours = { ...CAFE, week: [{ weekdays: [1, 2, 3, 4, 5, 6, 7], ...whole }] };
    const spans = openSpans(always, ZONE, at('2027-01-05T12:00'), at('2027-01-08T12:00'));
    expect(spans).toEqual([{ start: at('2027-01-05T00:00'), end: at('2027-01-09T00:00') }]);
    expect(nextChange(always, ZONE, at('2027-01-05T12:00'))).toBeNull();
  });

  it('know when they change, also after a long vacation', () => {
    const next = (local: string, hours = CAFE) => nextChange(hours, ZONE, at(local));
    expect(next('2027-01-05T12:00')).toEqual(at('2027-01-05T14:00'));
    expect(next('2027-01-05T14:00')).toEqual(at('2027-01-05T17:00'));
    expect(next('2027-01-10T21:00')).toEqual(at('2027-01-12T11:00'));
    const exceptions = [{ firstDate: '2027-01-11', lastDate: '2027-03-01', periods: [] }];
    expect(next('2027-01-20T12:00', { ...CAFE, exceptions })).toEqual(at('2027-03-02T11:00'));
    expect(next('2027-01-20T12:00', { ...CAFE, week: [] })).toBeNull();
  });

  it('keep the clock time when summer time begins', () => {
    // On March 28, 2027 the clocks skip from two to three.
    const night: Hours = {
      ...CAFE,
      week: [{ weekdays: [6], startTime: '20:00', endTime: '04:00' }],
    };
    const [span] = openSpans(night, ZONE, at('2027-03-27T12:00'), at('2027-03-28T12:00'));
    expect(span).toEqual({
      start: new Date('2027-03-27T19:00Z'),
      end: new Date('2027-03-28T02:00Z'),
    });
  });
});
