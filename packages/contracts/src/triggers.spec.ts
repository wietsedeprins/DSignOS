import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { keyOf, PIN_KEYS, PINS, triggerInputSchema } from './triggers.js';

it('has the same pins in the same order as the installer of the player', () => {
  const script = new URL('../../../deploy/player/install.sh', import.meta.url);
  const [, pins = ''] = /^PINS=\((.*)\)$/m.exec(readFileSync(script, 'utf8')) ?? [];
  expect(pins.split(' ').map(Number)).toEqual(PINS);
  // The installer counts up from F13.
  expect(PINS.map((pin) => PIN_KEYS[pin as keyof typeof PIN_KEYS])).toEqual(
    PINS.map((_, index) => `F${13 + index}`),
  );
});

it('knows what a player hears', () => {
  expect(keyOf({ type: 'pin', pin: 17 })).toBe('F18');
  expect(keyOf({ type: 'key', code: 'KeyB' })).toBe('KeyB');
  for (const input of [
    { type: 'pin', pin: 2 },
    { type: 'key', code: 'b' },
    { type: 'key', code: '<b>' },
  ]) {
    expect(triggerInputSchema.safeParse(input).success).toBe(false);
  }
});
