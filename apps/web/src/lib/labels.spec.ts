import { createTenantSchema, timezoneSchema } from '@dsignos/contracts';
import { describe, expect, it } from 'vitest';
import {
  byName,
  countryName,
  countryOptions,
  duration,
  gigabytes,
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
