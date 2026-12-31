import { describe, expect, it } from 'vitest';
import { nearest, segments, timeTicks, valueTicks } from './chart';

const HOUR = 3_600_000;

describe('chart', () => {
  it('breaks the line where measurements are missing', () => {
    const points = [0, 5, 10, 25, 30].map((at) => ({ at, value: at }));
    expect(segments(points, 5).map((run) => run.map(({ at }) => at))).toEqual([
      [0, 5, 10],
      [25, 30],
    ]);
    expect(segments([{ at: 0, value: null }], 5)).toEqual([]);
  });

  it.each([
    [
      [48.2, 61.9],
      [40, 50, 60, 70],
    ],
    [
      [20, 20],
      [19.5, 20, 20.5],
    ],
    [
      [0, 100],
      [0, 50, 100],
    ],
    [
      [19.92, 20.31],
      [19, 20, 21],
    ],
  ])('puts round numbers around %j', (values, ticks) => {
    expect(valueTicks(values)).toEqual(ticks);
  });

  it('marks whole hours in a day, and midnights in a longer period', () => {
    const from = new Date(2026, 11, 29, 9, 20).getTime();
    expect(timeTicks(from - HOUR / 15, from + 24 * HOUR).map(({ label }) => label)).toEqual([
      '12:00',
      '18:00',
      '00:00',
      '06:00',
    ]);
    const week = timeTicks(from, from + 168 * HOUR);
    expect(week).toHaveLength(7);
    expect(week[0]?.label).toBe('30/12');
    expect(timeTicks(from, from + 720 * HOUR)).toHaveLength(5);
    expect(timeTicks(from, from + 90 * 24 * HOUR)).toHaveLength(6);
    expect(timeTicks(from, from + 365 * 24 * HOUR)).toHaveLength(6);
  });

  it('finds the closest point', () => {
    const points = [
      { at: 0, value: 1 },
      { at: 10, value: 2 },
    ];
    expect(nearest(points, 6)?.value).toBe(2);
    expect(nearest([], 6)).toBeUndefined();
  });
});
