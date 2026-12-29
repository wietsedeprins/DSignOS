import { describe, expect, it } from 'vitest';
import { problemIn } from './nesting.js';

/** "a>b,L" means: playlist a holds playlist b and a layout. */
const check = (lines: string[], inZones: string[] = []) =>
  problemIn({
    playlists: new Map(
      lines.map((line) => {
        const [id = '', held = ''] = line.split('>');
        const all = held.split(',');
        const children = new Set(all.filter((it) => it !== 'L'));
        return [id, { children, hasLayout: all.includes('L') }];
      }),
    ),
    inZones: new Set(inZones),
  });

describe('playlists in playlists', () => {
  it('may be deep, and may use the same playlist twice', () => {
    expect(check(['a>b,c', 'b>d', 'c>d', 'd>e'], ['a'])).toBe(null);
  });

  it('may not go round, at any depth', () => {
    expect(check(['a>a'])).toBe('loop');
    expect(check(['a>b', 'b>c', 'c>a'])).toBe('loop');
    expect(check(['x>y,b', 'b>L,c', 'c>b'])).toBe('loop');
  });

  it('may hold a layout, but then not be in one', () => {
    expect(check(['a>b', 'b>L', 'c>d'], ['c'])).toBe(null);
    expect(check(['a>b', 'b>L'], ['a'])).toBe('layout_in_layout');
  });
});
