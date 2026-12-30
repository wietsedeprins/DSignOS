import { describe, expect, it } from 'vitest';
import { matches } from './search';

describe('matches', () => {
  it.each([
    ['Café Demo Gent', 'cafe', true],
    ['Café Demo Gent', 'gent CAFÉ', true],
    ['Croque uit het vuistje', 'vuist', true],
    ['Café Demo Gent', 'cafe brugge', false],
  ])('%j for %j: %j', (name, wanted, found) => {
    expect(matches(name, wanted)).toBe(found);
  });
});
