import { describe, expect, it } from 'vitest';
import {
  byPrecedence,
  type Candidate,
  type ClockHours,
  dailyRule,
  existsLocally,
  firstOverlap,
  isFinished,
  isRunning,
  occurrences,
  program,
  type Rule,
  toInstant,
  toLocal,
  type Weekly,
} from './index.js';

const BRUSSELS = 'Europe/Brussels';
const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];
const at = (iso: string) => new Date(iso);

function rule(start: string, end: string | null, recurrence: Partial<Weekly> | null): Rule {
  return {
    timezone: BRUSSELS,
    startsAt: toInstant(start, BRUSSELS),
    endsAt: end === null ? null : toInstant(end, BRUSSELS),
    recurrence: recurrence && { weekdays: EVERY_DAY, until: null, ...recurrence },
  };
}

/** The occurrences as "start/end" in UTC. */
const utc = (value: Rule, from: string, to: string) =>
  occurrences(value, at(from), at(to)).map(({ start, end }) =>
    [start, end].map((time) => time?.toISOString().slice(0, 16) ?? '').join('/'),
  );

describe('local time', () => {
  it('follows summer and winter time in Brussels', () => {
    expect(toInstant('2027-01-15T12:00', BRUSSELS)).toEqual(at('2027-01-15T11:00Z'));
    expect(toInstant('2027-07-15T12:00', BRUSSELS)).toEqual(at('2027-07-15T10:00Z'));
    expect(toLocal(at('2027-07-15T22:00Z'), BRUSSELS)).toBe('2027-07-16T00:00');
  });

  it('moves a skipped time to the moment the clocks change', () => {
    for (const local of ['2027-03-28T02:00', '2027-03-28T02:01', '2027-03-28T02:59']) {
      expect(toInstant(local, BRUSSELS)).toEqual(at('2027-03-28T01:00Z'));
      expect(existsLocally(local, BRUSSELS)).toBe(false);
    }
    expect(toInstant('2027-03-28T01:59', BRUSSELS)).toEqual(at('2027-03-28T00:59Z'));
    expect(toInstant('2027-03-28T03:00', BRUSSELS)).toEqual(at('2027-03-28T01:00Z'));
    expect(existsLocally('2027-03-28T03:00', BRUSSELS)).toBe(true);
  });

  it('takes the first of a time that occurs twice', () => {
    expect(toInstant('2027-10-31T02:30', BRUSSELS)).toEqual(at('2027-10-31T00:30Z'));
    expect(toInstant('2027-10-31T03:00', BRUSSELS)).toEqual(at('2027-10-31T02:00Z'));
    expect(existsLocally('2027-10-31T02:30', BRUSSELS)).toBe(true);
  });

  it('works at both ends of the world and with half hours', () => {
    expect(toInstant('2027-01-01T00:00', 'Pacific/Auckland')).toEqual(at('2026-12-31T11:00Z'));
    expect(toInstant('2027-01-01T00:00', 'America/Los_Angeles')).toEqual(at('2027-01-01T08:00Z'));
    expect(toInstant('2027-01-01T00:00', 'Asia/Kolkata')).toEqual(at('2026-12-31T18:30Z'));
    // Lord Howe skips only half an hour.
    expect(toInstant('2027-10-03T02:15', 'Australia/Lord_Howe')).toEqual(at('2027-10-02T15:30Z'));
  });
});

describe('recurrence', () => {
  it('keeps the clock time when summer time begins and ends', () => {
    const lunch = rule('2027-03-01T11:30', '2027-03-01T14:00', {});
    expect(utc(lunch, '2027-03-27T00:00Z', '2027-03-29T00:00Z')).toEqual([
      '2027-03-27T10:30/2027-03-27T13:00',
      '2027-03-28T09:30/2027-03-28T12:00',
    ]);
    expect(utc(lunch, '2027-10-30T00:00Z', '2027-11-01T00:00Z')).toEqual([
      '2027-10-30T09:30/2027-10-30T12:00',
      '2027-10-31T10:30/2027-10-31T13:00',
    ]);
  });

  it('lasts 23 or 25 hours when a whole day does', () => {
    const allDay = rule('2027-03-01T00:00', '2027-03-02T00:00', {});
    expect(utc(allDay, '2027-03-28T10:00Z', '2027-03-28T11:00Z')).toEqual([
      '2027-03-27T23:00/2027-03-28T22:00',
    ]);
    expect(utc(allDay, '2027-10-31T10:00Z', '2027-10-31T11:00Z')).toEqual([
      '2027-10-30T22:00/2027-10-31T23:00',
    ]);
  });

  it('shortens or skips what falls in the hour that does not exist', () => {
    const day = ['2027-03-28T00:00Z', '2027-03-28T12:00Z'] as const;
    expect(utc(rule('2027-03-01T02:30', '2027-03-01T03:30', {}), ...day)).toEqual([
      '2027-03-28T01:00/2027-03-28T01:30',
    ]);
    expect(utc(rule('2027-03-01T02:00', '2027-03-01T03:00', {}), ...day)).toEqual([]);
  });

  it('runs past midnight, and is found on the morning after', () => {
    const night = rule('2027-01-01T22:00', '2027-01-02T04:00', { weekdays: [5, 6] });
    // Saturday 9 January, early in the morning: that is still the night of Friday.
    expect(utc(night, '2027-01-09T01:00Z', '2027-01-09T02:00Z')).toEqual([
      '2027-01-08T21:00/2027-01-09T03:00',
    ]);
    expect(utc(night, '2027-01-10T04:00Z', '2027-01-15T12:00Z')).toEqual([]);
  });

  it('respects the weekdays, the first and the last date', () => {
    const value = rule('2027-01-06T09:00', '2027-01-06T10:00', {
      weekdays: [1, 3],
      until: '2027-01-13',
    });
    expect(utc(value, '2027-01-01T00:00Z', '2027-02-01T00:00Z')).toEqual([
      '2027-01-06T08:00/2027-01-06T09:00',
      '2027-01-11T08:00/2027-01-11T09:00',
      '2027-01-13T08:00/2027-01-13T09:00',
    ]);
  });

  it('does not count the moment of the end', () => {
    const once = rule('2027-01-06T09:00', '2027-01-06T10:00', null);
    expect(utc(once, '2027-01-06T09:00Z', '2027-01-06T10:00Z')).toEqual([]);
    expect(utc(once, '2027-01-06T07:00Z', '2027-01-06T08:00Z')).toEqual([]);
    expect(
      utc(rule('2027-01-06T09:00', null, null), '2030-01-01T00:00Z', '2030-01-02T00:00Z'),
    ).toHaveLength(1);
  });
});

describe('firstOverlap', () => {
  const now = at('2027-01-01T00:00Z');
  const lunch = rule('2027-01-04T11:00', '2027-01-04T14:00', { weekdays: [1, 2, 3] });

  it('finds the first moment that both are active', () => {
    const wednesday = rule('2027-01-04T13:00', '2027-01-04T18:00', { weekdays: [3, 5] });
    expect(firstOverlap(lunch, wednesday, now)).toEqual(at('2027-01-06T12:00Z'));
    expect(firstOverlap(wednesday, lunch, now)).toEqual(at('2027-01-06T12:00Z'));
    const promotion = rule('2028-05-02T12:00', '2028-05-02T12:30', null);
    expect(firstOverlap(lunch, promotion, now)).toEqual(at('2028-05-02T10:00Z'));
    const forever = rule('2026-01-01T00:00', null, null);
    expect(firstOverlap(forever, lunch, now)).toEqual(at('2027-01-04T10:00Z'));
  });

  it('ignores neighbours, other days and the past', () => {
    const after = rule('2027-01-04T14:00', '2027-01-04T18:00', {});
    expect(firstOverlap(lunch, after, now)).toBeNull();
    const thursday = rule('2027-01-04T11:00', '2027-01-04T14:00', { weekdays: [4] });
    expect(firstOverlap(lunch, thursday, now)).toBeNull();
    const old = rule('2027-01-04T11:00', '2027-01-04T14:00', { until: '2027-01-10' });
    expect(firstOverlap(lunch, old, now)).not.toBeNull();
    expect(firstOverlap(lunch, old, at('2027-01-11T00:00Z'))).toBeNull();
  });
});

describe('isFinished', () => {
  it('looks at what is left, also of a night that has begun', () => {
    const night = rule('2027-01-01T22:00', '2027-01-02T04:00', { until: '2027-01-08' });
    expect(isFinished(night, at('2027-01-09T02:00Z'))).toBe(false);
    expect(isFinished(night, at('2027-01-09T03:00Z'))).toBe(true);
    expect(
      isFinished(rule('2030-01-01T09:00', '2030-01-01T10:00', {}), at('2027-01-01T00:00Z')),
    ).toBe(false);
    expect(isFinished(rule('2027-01-01T09:00', null, null), at('2030-01-01T00:00Z'))).toBe(false);
  });

  it('is true when no date fits', () => {
    const never = rule('2027-01-04T09:00', '2027-01-04T10:00', {
      weekdays: [7],
      until: '2027-01-05',
    });
    expect(isFinished(never, at('2027-01-01T00:00Z'))).toBe(true);
  });
});

describe('program', () => {
  const candidate = (id: string, changes: Partial<Candidate> = {}): Candidate => ({
    id,
    level: 'scheduled',
    priority: 1,
    createdAt: at('2027-01-01T00:00Z'),
    rule: null,
    ...changes,
  });
  const plays = (candidates: Candidate[], from = '2027-01-04T00:00Z', to = '2027-01-05T00:00Z') =>
    program(candidates, at(from), at(to)).map(
      ({ start, end, candidate: winner }) =>
        `${start.toISOString().slice(11, 16)}-${end.toISOString().slice(11, 16)} ${winner?.id}`,
    );

  it('lets emergency beat scheduled, default and fallback, whatever the priority', () => {
    const day = [
      candidate('fallback', { level: 'fallback', priority: 9 }),
      candidate('default', { level: 'default', priority: 9 }),
      candidate('lunch', {
        priority: 9,
        rule: rule('2027-01-04T11:00', '2027-01-04T14:00', {}),
      }),
      candidate('fire', {
        level: 'emergency',
        rule: rule('2027-01-04T12:00', '2027-01-04T13:00', null),
      }),
    ];
    const expected = [
      '00:00-10:00 default',
      '10:00-11:00 lunch',
      '11:00-12:00 fire',
      '12:00-13:00 lunch',
      '13:00-00:00 default',
    ];
    expect(plays(day)).toEqual(expected);
    expect(plays([...day].reverse())).toEqual(expected);
  });

  it('decides within a level by priority, then by the newest, then by id', () => {
    const order = [
      candidate('high', { priority: 3, createdAt: at('2020-01-01T00:00Z') }),
      candidate('newest', { createdAt: at('2027-01-02T00:00Z') }),
      candidate('b'),
      candidate('a'),
    ];
    for (const shuffled of [order, [...order].reverse(), [2, 0, 3, 1].map((i) => order[i]!)]) {
      expect([...shuffled].sort(byPrecedence).map(({ id }) => id)).toEqual(
        order.map(({ id }) => id),
      );
    }
  });

  it('says when there is nothing to show', () => {
    const morning = candidate('m', { rule: rule('2027-01-04T07:00', '2027-01-04T08:00', null) });
    expect(plays([morning])).toEqual([
      '00:00-06:00 undefined',
      '06:00-07:00 m',
      '07:00-00:00 undefined',
    ]);
    expect(plays([])).toEqual(['00:00-00:00 undefined']);
  });

  it('does not cut something that goes on without a pause', () => {
    const allDay = candidate('all', { rule: rule('2027-01-01T00:00', '2027-01-02T00:00', {}) });
    expect(plays([allDay], '2027-01-04T00:00Z', '2027-01-08T00:00Z')).toEqual(['00:00-00:00 all']);
  });
});

describe('hours of every week', () => {
  const hours = {
    ...{ timezone: BRUSSELS, firstDate: '2027-01-04', lastDate: '2027-01-08' },
    ...{ weekdays: [1, 5], startTime: '22:00', endTime: '02:00' },
  };

  it('can go on after midnight, also on the last date', () => {
    expect(utc(dailyRule(hours), '2027-01-01T00:00Z', '2027-02-01T00:00Z')).toEqual([
      '2027-01-04T21:00/2027-01-05T01:00',
      '2027-01-08T21:00/2027-01-09T01:00',
    ]);
  });

  it('last a whole day when they end at the time they start', () => {
    const always = dailyRule({ ...hours, weekdays: [1], startTime: '00:00', endTime: '00:00' });
    expect(utc(always, '2027-01-01T00:00Z', '2027-02-01T00:00Z')).toEqual([
      '2027-01-03T23:00/2027-01-04T23:00',
    ]);
  });
});

/** Something that happens every month or year. */
const rare = (start: string, end: string, recurrence: Rule['recurrence']): Rule => ({
  ...rule(start, end, null),
  recurrence,
});
const datesOf = (value: Rule, from: string, to: string) =>
  occurrences(value, at(from), at(to)).map(({ start }) => toLocal(start, BRUSSELS));

describe('every month', () => {
  it('uses the last day of a month that is too short', () => {
    const monthly = rare('2027-01-31T09:00', '2027-01-31T10:00', { monthly: 'date', until: null });
    expect(datesOf(monthly, '2027-01-01T00:00Z', '2027-06-01T00:00Z')).toEqual([
      '2027-01-31T09:00',
      '2027-02-28T09:00',
      '2027-03-31T09:00',
      '2027-04-30T09:00',
      '2027-05-31T09:00',
    ]);
  });

  it('knows the second Tuesday and the last Friday', () => {
    const second = rare('2027-01-12T09:00', '2027-01-12T10:00', {
      monthly: 'weekday',
      until: null,
    });
    expect(datesOf(second, '2027-01-01T00:00Z', '2027-05-01T00:00Z')).toEqual([
      ...['2027-01-12T09:00', '2027-02-09T09:00', '2027-03-09T09:00', '2027-04-13T09:00'],
    ]);
    const last = rare('2027-01-29T22:00', '2027-01-30T02:00', {
      ...{ monthly: 'last_weekday', until: '2027-04-30' },
    });
    expect(datesOf(last, '2027-01-01T00:00Z', '2028-01-01T00:00Z')).toEqual([
      ...['2027-01-29T22:00', '2027-02-26T22:00', '2027-03-26T22:00', '2027-04-30T22:00'],
    ]);
  });

  it('is found while it goes on for days', () => {
    const week = rare('2027-01-28T08:00', '2027-02-04T08:00', { monthly: 'date', until: null });
    expect(utc(week, '2027-03-02T00:00Z', '2027-03-03T00:00Z')).toEqual([
      '2027-02-28T07:00/2027-03-07T07:00',
    ]);
  });
});

describe('every year', () => {
  const holidays = rare('2026-12-01T00:00', '2027-01-07T00:00', { yearly: true, until: null });

  it('goes on past New Year', () => {
    expect(utc(holidays, '2028-01-02T00:00Z', '2028-01-03T00:00Z')).toEqual([
      '2027-11-30T23:00/2028-01-06T23:00',
    ]);
    expect(occurrences(holidays, at('2028-01-07T00:00Z'), at('2028-11-30T00:00Z'))).toEqual([]);
  });

  it('puts February 29 on 28 in most years', () => {
    const leap = rare('2028-02-29T09:00', '2028-02-29T10:00', { yearly: true, until: null });
    expect(
      datesOf(leap, '2028-01-01T00:00Z', '2033-01-01T00:00Z').map((it) => it.slice(0, 10)),
    ).toEqual(['2028-02-29', '2029-02-28', '2030-02-28', '2031-02-28', '2032-02-29']);
  });

  it('is not finished between two times, and is after the last one', () => {
    expect(isFinished(holidays, at('2027-02-01T00:00Z'))).toBe(false);
    const once = { ...holidays, recurrence: { yearly: true as const, until: '2027-06-01' } };
    expect(isFinished(once, at('2027-02-01T00:00Z'))).toBe(true);
  });

  it('is compared with something that happens every week', () => {
    const fridays = rule('2027-01-08T17:00', '2027-01-08T19:00', { weekdays: [5] });
    const now = at('2027-02-01T00:00Z');
    const first = at('2027-12-03T16:00Z');
    expect(firstOverlap(fridays, holidays, now)).toEqual(first);
    expect(firstOverlap(holidays, fridays, now)).toEqual(first);
  });
});

describe('hours on the clock', () => {
  const hours = (changes: Partial<ClockHours> = {}): ClockHours => ({
    ...{
      weekdays: EVERY_DAY,
      startTime: '17:00',
      endTime: '19:00',
      firstDate: null,
      lastDate: null,
    },
    ...changes,
  });
  // 29 December 2026 is a Tuesday.
  const at = (time: string, date = '2026-12-29') => `${date}T${time}`;

  it('from its start up to its end, on its days and dates', () => {
    const evening = hours({ weekdays: [2], firstDate: '2026-12-29', lastDate: '2027-01-05' });
    expect(isRunning(evening, at('16:59'))).toBe(false);
    expect(isRunning(evening, at('17:00'))).toBe(true);
    expect(isRunning(evening, at('18:59'))).toBe(true);
    expect(isRunning(evening, at('19:00'))).toBe(false);
    expect(isRunning(evening, at('18:00', '2026-12-30'))).toBe(false);
    expect(isRunning(evening, at('18:00', '2026-12-22'))).toBe(false);
    expect(isRunning(evening, at('18:00', '2027-01-05'))).toBe(true);
    expect(isRunning(evening, at('18:00', '2027-01-12'))).toBe(false);
  });

  it('past midnight, as part of the day on which it began', () => {
    const late = hours({ weekdays: [2], startTime: '22:00', endTime: '02:00' });
    const last = { ...late, lastDate: '2026-12-29' };
    expect(isRunning(late, at('01:00'))).toBe(false);
    expect(isRunning(late, at('22:00'))).toBe(true);
    expect(isRunning(last, at('01:59', '2026-12-30'))).toBe(true);
    expect(isRunning(last, at('02:00', '2026-12-30'))).toBe(false);
    expect(isRunning(late, at('22:00', '2026-12-30'))).toBe(false);
  });

  it('a whole day from midnight to midnight', () => {
    const all = hours({ weekdays: [2], startTime: '00:00', endTime: '00:00' });
    expect(isRunning(all, at('00:00'))).toBe(true);
    expect(isRunning(all, at('23:59'))).toBe(true);
    expect(isRunning(all, at('00:00', '2026-12-30'))).toBe(false);
  });
});
