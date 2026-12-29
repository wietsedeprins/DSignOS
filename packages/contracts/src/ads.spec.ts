import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { adMisfit, saveBookingSchema } from './index.js';

it.each([
  ['a wide image', 1920, 1080, null, null],
  ['a square image', 500, 500, null, null],
  ['a standing image', 1080, 1920, null, 'orientation'],
  ['a video of the right length', 1920, 1080, 10_040, null],
  ['a video that is too long', 1920, 1080, 12_000, 'too_long'],
])('whether an advertisement fits: %s', (_name, width, height, durationMs, expected) => {
  const placement = { orientation: 'landscape', durationMs: 10_000 };
  expect(adMisfit({ width, height, durationMs }, placement)).toBe(expected);
});

describe('booking', () => {
  const target = { type: 'player', id: randomUUID() };
  const booking = {
    ...{ placementId: randomUUID(), targets: [target], timezone: 'Europe/Brussels' },
    ...{ firstDate: '2027-01-01', lastDate: '2027-01-31', weekdays: [5, 1, 5] },
    ...{ startTime: '09:00', endTime: '17:00' },
  };

  it('is complete without limits, and sorts its days', () => {
    const saved = saveBookingSchema.parse(booking);
    expect(saved).toMatchObject({ weekdays: [1, 5], maxPlays: null, maxPlaysPerDay: null });
  });

  it.each([
    ['ends before it starts', { lastDate: '2026-12-31' }],
    ['lasts longer than a year', { lastDate: '2028-03-01' }],
    ['has no days', { weekdays: [] }],
    ['has a wrong time', { startTime: '24:00' }],
    ['has the same screen twice', { targets: [target, target] }],
    ['has no plays', { maxPlays: 0 }],
    ['names a tenant', { tenantId: randomUUID() }],
  ])('is refused when it %s', (_name, change) => {
    expect(saveBookingSchema.safeParse({ ...booking, ...change }).success).toBe(false);
  });
});
