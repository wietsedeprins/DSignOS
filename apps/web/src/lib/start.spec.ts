import { describe, expect, it } from 'vitest';
import { isStarting, startOf } from './start';

const content = { type: 'layout' as const, id: '1', name: 'Dagschotel' };
const everywhere = [{ scope: { type: 'tenant' as const }, content }];
const fresh = { name: 'nieuw', pairedAt: null, playing: null };
const paired = { ...fresh, name: 'gekoppeld', pairedAt: '2026-12-30T10:00:00.000Z' };
const working = {
  ...paired,
  name: 'speelt',
  playing: { type: 'layout' as const, id: '1', name: '' },
};

describe('startOf', () => {
  it.each([
    ['place', { locations: [], defaults: [], players: [] }],
    ['content', { locations: [{}], defaults: [], players: [] }],
    ['screen', { locations: [{}], defaults: everywhere, players: [] }],
    ['screen', { locations: [{}], defaults: everywhere, players: [fresh] }],
    ['live', { locations: [{}], defaults: everywhere, players: [fresh, paired] }],
    [null, { locations: [{}], defaults: everywhere, players: [fresh, paired, working] }],
    // Somebody who found the way without help is not sent back.
    [null, { locations: [], defaults: [], players: [working] }],
  ])('comes to %s', (step, have) => {
    expect(startOf(have).step).toBe(step);
  });

  it('goes on with the screen that is furthest', () => {
    const have = { locations: [{}], defaults: everywhere };
    expect(startOf({ ...have, players: [fresh, paired, working] }).screen).toBe(working);
    expect(startOf({ ...have, players: [fresh, paired] }).screen).toBe(paired);
    expect(startOf({ ...have, players: [fresh] }).screen).toBe(fresh);
  });

  it('does not count content for one screen only', () => {
    const defaults = [{ scope: { type: 'player' as const, id: '2' }, content }];
    expect(startOf({ locations: [{}], defaults, players: [] })).toMatchObject({
      ...{ step: 'content', content: null },
    });
  });
});

it('a customer is starting until a screen was paired', () => {
  expect(isStarting([])).toBe(true);
  expect(isStarting([fresh])).toBe(true);
  expect(isStarting([fresh, paired])).toBe(false);
});
