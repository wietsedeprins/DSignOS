import type { CalendarEntry } from '@dsignos/contracts';
import { expect, it } from 'vitest';
import { blocksOf, clock, hoursFor, mondayOf, planOf } from './calendar';

const entry = (name: string, startsAt: string, endsAt: string | null): CalendarEntry => ({
  ...{ scheduleId: name, name, level: 'scheduled', priority: 2 },
  content: { type: 'playlist', id: name, name },
  startsAt: `${startsAt}:00.000Z`,
  endsAt: endsAt && `${endsAt}:00.000Z`,
});
const draw = (entries: CalendarEntry[], date: string) =>
  blocksOf(entries, date, 'Europe/Brussels').map(
    ({ entry, from, to, lane, lanes }) => `${entry.name} ${from}-${to} ${lane + 1}/${lanes}`,
  );

it('starts a week on Monday', () => {
  expect(mondayOf('2027-01-03')).toBe('2026-12-28');
  expect(mondayOf('2027-01-04')).toBe('2027-01-04');
});

it('splits a night over two days, in local time', () => {
  const night = [entry('nacht', '2027-01-08T21:00', '2027-01-09T03:00')];
  expect(draw(night, '2027-01-08')).toEqual(['nacht 1320-1440 1/1']);
  expect(draw(night, '2027-01-09')).toEqual(['nacht 0-240 1/1']);
  expect(draw(night, '2027-01-10')).toEqual([]);
});

it('leaves out the day after something that ends at midnight', () => {
  const allDay = [entry('dag', '2027-01-07T23:00', '2027-01-08T23:00')];
  expect(draw(allDay, '2027-01-08')).toEqual(['dag 0-1440 1/1']);
  expect(draw(allDay, '2027-01-09')).toEqual([]);
});

it('puts what overlaps side by side, and gives the rest all the room', () => {
  const day = [
    entry('a', '2027-01-08T08:00', '2027-01-08T10:00'),
    entry('b', '2027-01-08T09:00', '2027-01-08T11:00'),
    entry('c', '2027-01-08T10:00', '2027-01-08T12:00'),
    entry('d', '2027-01-08T12:00', null),
  ];
  expect(draw(day, '2027-01-08')).toEqual([
    'a 540-660 1/2',
    'b 600-720 2/2',
    'c 660-780 1/2',
    'd 780-1440 1/1',
  ]);
});

it('draws the hours of an ordinary day, and more when that is needed', () => {
  expect(hoursFor([])).toEqual({ first: 7, last: 23 });
  expect(hoursFor([{ from: 330, to: 1440 }])).toEqual({ first: 5, last: 24 });
});

it('says what is on now, by the clock of the customer', () => {
  const entries = [
    entry('lunch', '2027-01-08T10:30', '2027-01-08T13:30'),
    entry('avond', '2027-01-08T16:00', '2027-01-08T21:00'),
  ];
  const plan = planOf(entries, '2027-01-08T14:29', 'Europe/Brussels');
  expect(plan.map(({ entry, from, now }) => [entry.name, clock(from), now])).toEqual([
    ['lunch', '11:30', true],
    ['avond', '17:00', false],
  ]);
  expect(planOf(entries, '2027-01-08T14:30', 'Europe/Brussels').some(({ now }) => now)).toBe(false);
});
