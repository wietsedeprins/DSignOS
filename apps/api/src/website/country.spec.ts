import { expect, it } from 'vitest';
import { countryOf } from './country.js';

it.each([
  ['Europe/Brussels', 'BE'],
  ['Europe/Amsterdam', 'NL'],
  ['Europe/Luxembourg', 'LU'],
  ['Europe/Paris', 'FR'],
  // Old and new names of one zone.
  ['Europe/Kiev', 'UA'],
  ['Europe/Kyiv', 'UA'],
  ['Asia/Calcutta', 'IN'],
  ['UTC', ''],
  ['Nergens/Huis', ''],
  ['', ''],
])('finds the country of %s', (timeZone, country) => {
  expect(countryOf(timeZone)).toBe(country);
});
