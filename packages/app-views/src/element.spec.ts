import { builtInFontSchema } from '@dsignos/contracts';
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { FONT_NAMES, fontFamily, outlineOf } from './element.js';

it('draws shapes that stay inside their box', () => {
  expect(outlineOf('rectangle', 200, 100, 0)).toBe('M0 0H200V100H0Z');
  // The corners cannot be rounder than half of the shortest side.
  expect(outlineOf('rectangle', 200, 100, 999)).toBe(outlineOf('rectangle', 200, 100, 50));
  expect(outlineOf('ellipse', 200, 100, 0)).toContain('A100 50');
  for (const shape of ['triangle', 'arrow'] as const) {
    for (const [width, height] of [
      [200, 100],
      [2, 2],
      [40, 900],
    ] as const) {
      const numbers =
        outlineOf(shape, width, height, 0)
          .match(/-?[\d.]+/g)
          ?.map(Number) ?? [];
      expect(Math.min(...numbers)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...numbers)).toBeLessThanOrEqual(Math.max(width, height));
    }
  }
});

it('has a file for every font that comes with the software', async () => {
  const css = await readFile(new URL('fonts.css', import.meta.url), 'utf8');
  for (const font of builtInFontSchema.options) {
    expect(css).toContain(`@fontsource/${font}/latin-400.css`);
    expect(fontFamily(font)).toContain(FONT_NAMES[font]);
  }
  expect(fontFamily('0b9d1f0a-0000-4000-8000-000000000000')).toContain('"own-0b9d1f0a');
});
