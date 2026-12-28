import { createTenantSchema, timezoneSchema } from '@dsignos/contracts';
import { describe, expect, it } from 'vitest';
import {
  byName,
  countryName,
  countryOptions,
  duration,
  fileSize,
  gigabytes,
  playingTime,
  timezoneOptions,
  toSlug,
} from './labels';

describe('toSlug', () => {
  it.each([
    ['Café De Zwaan', 'cafe-de-zwaan'],
    ["  't Hoekje & Co.  ", 't-hoekje-co'],
    [`${'a'.repeat(62)} b`, 'a'.repeat(62)],
  ])('turns %j into a slug that the API accepts', (name, slug) => {
    expect(toSlug(name)).toBe(slug);
    expect(createTenantSchema.shape.slug.safeParse(slug).success).toBe(true);
  });
});

describe('options', () => {
  it('keeps a stored value that is not in the list', () => {
    expect(countryOptions()).not.toContain('US');
    expect(countryOptions('US')).toContain('US');
    expect(timezoneOptions('UTC')).toContain('UTC');
  });

  it('offers only timezones that the API accepts', () => {
    expect(timezoneOptions().filter((zone) => !timezoneSchema.safeParse(zone).success)).toEqual([]);
  });

  it('names countries in Dutch', () => {
    expect(countryName('BE')).toBe('België');
  });
});

it('measurements are readable', () => {
  expect([59, 720, 15_120, 273_600].map(duration)).toEqual([
    '0 min',
    '12 min',
    '4 u 12 min',
    '3 d 4 u',
  ]);
  expect(gigabytes(20_550_000_000)).toBe('20,6 GB');
});

it('byName sorts like a person would', () => {
  expect(byName(['Zaal 10', 'zaal 2', 'École', 'Foyer'], (name) => name)).toEqual([
    'École',
    'Foyer',
    'zaal 2',
    'Zaal 10',
  ]);
});

it.each([
  [900, '1 kB'],
  [840_000, '840 kB'],
  [3_440_000, '3,4 MB'],
  [25_000_000, '25 MB'],
  [1_073_741_824, '1,1 GB'],
])('writes %i bytes as %s', (bytes, text) => {
  expect(fileSize(bytes)).toBe(text);
});

it.each([
  [400, '0:00'],
  [12_000, '0:12'],
  [59_999, '1:00'],
  [3_723_000, '1:02:03'],
])('writes %i ms as %s', (ms, text) => {
  expect(playingTime(ms)).toBe(text);
});
