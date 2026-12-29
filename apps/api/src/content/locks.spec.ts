import type { SaveZone, TextElement } from '@dsignos/contracts';
import { describe, expect, it } from 'vitest';
import { respectsLocks } from './locks.js';

const text = (changes: Partial<TextElement> = {}): TextElement => ({
  ...{ type: 'text', text: 'Soep', font: 'inter', size: 80, bold: true, italic: false },
  ...{ color: '#ffffff', background: null, align: 'left', vertical: 'top', ...changes },
});
const zone = (changes: Partial<SaveZone> = {}): SaveZone => ({
  ...{ name: 'Z', x: 0, y: 0, width: 400, height: 100, fit: 'contain' },
  ...{ lock: 'none', action: null, content: text(), ...changes },
});
const picture = (id: string, changes: Partial<SaveZone> = {}) =>
  zone({ content: { type: 'media', id }, ...changes });

describe('respectsLocks', () => {
  it('leaves zones without a lock alone, wherever they are', () => {
    const logo = picture('logo', { lock: 'all' });
    expect(respectsLocks([logo, zone()], [zone({ x: 5 }), logo, picture('b')])).toBe(true);
  });

  it('keeps what a touch does', () => {
    const home = zone({ lock: 'place', action: { type: 'home' } });
    expect(respectsLocks([home], [{ ...home, action: null }])).toBe(false);
    expect(respectsLocks([home], [{ ...home, content: text({ text: 'Start' }) }])).toBe(true);
  });

  it('lets the text or the picture change when only the place is locked', () => {
    const before = [zone({ lock: 'place' }), picture('a', { lock: 'place' })];
    const after = [
      zone({ lock: 'place', content: text({ text: 'Stoofvlees' }) }),
      picture('b', { lock: 'place' }),
    ];
    expect(respectsLocks(before, after)).toBe(true);
  });

  it.each([
    ['another place', { x: 1 }],
    ['another colour', { content: text({ color: '#000000' }) }],
    ['a picture instead of a text', { content: { type: 'media' as const, id: 'a' } }],
    ['another name', { name: 'Y' }],
    ['no lock', { lock: 'none' as const }],
    ['a stronger lock', { lock: 'all' as const }],
  ])('refuses %s when the place is locked', (_what, changes) => {
    const before = zone({ lock: 'place' });
    expect(respectsLocks([before], [{ ...before, ...changes }])).toBe(false);
  });

  it('refuses everything else when all of it is locked', () => {
    const before = zone({ lock: 'all' });
    const after = { ...before, content: text({ text: 'X' }) };
    expect(respectsLocks([before], [after])).toBe(false);
    expect(respectsLocks([before], [])).toBe(false);
    expect(respectsLocks([before], [before, before])).toBe(false);
    expect(respectsLocks([], [before])).toBe(false);
  });

  it('keeps locked parts in the same order', () => {
    const [a, b] = [picture('a', { lock: 'all' }), picture('b', { lock: 'all' })];
    expect(respectsLocks([a, b], [b, a])).toBe(false);
  });
});
