import type { OpeningHours } from '@dsignos/contracts';
import { describe, expect, it } from 'vitest';
import { NEW_HOURS, openingHoursProblem, toDays, toWeek } from './opening-hours';

const [lunch, dinner] = [
  { startTime: '11:30', endTime: '14:00' },
  { startTime: '18:00', endTime: '01:00' },
];
const week = [
  { weekdays: [5, 6], ...dinner },
  { weekdays: [1, 5], ...lunch },
];

describe('opening hours', () => {
  it('are shown per day, and saved together', () => {
    const days = toDays({ week });
    expect(days).toEqual([[lunch], [], [], [], [lunch, dinner], [dinner], []]);
    const saved = toWeek(days);
    expect(saved).toEqual([
      { weekdays: [1, 5], ...lunch },
      { weekdays: [5, 6], ...dinner },
    ]);
    expect(toWeek([[lunch, lunch]])).toEqual([{ weekdays: [1], ...lunch }]);
  });

  it('say what is not filled in', () => {
    const hours = (exception: Partial<OpeningHours['exceptions'][number]>): OpeningHours => ({
      ...NEW_HOURS,
      exceptions: [
        {
          ...{ name: '', firstDate: '2027-07-01', lastDate: '2027-07-14' },
          periods: [],
          ...exception,
        },
      ],
    });
    expect(openingHoursProblem(hours({}))).toBeUndefined();
    expect(openingHoursProblem(hours({ firstDate: '' }))).toContain('eerste');
    expect(openingHoursProblem(hours({ lastDate: '2027-06-01' }))).toContain('voor de eerste');
    expect(openingHoursProblem(hours({ periods: [{ ...lunch, endTime: '' }] }))).toContain(
      'einduur',
    );
  });
});
