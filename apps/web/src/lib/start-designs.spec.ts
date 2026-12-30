import { createLayoutSchema, type Media, type Orientation } from '@dsignos/contracts';
import { describe, expect, it } from 'vitest';
import { toSaveZones } from './layouts';
import { fillIn, needsPhoto, startDesigns, textsIn } from './start-designs';

const photo = { id: '0b9d1f0a-0000-4000-8000-000000000000' } as Media;
const cases = (['landscape', 'portrait'] as Orientation[]).flatMap((hangs) =>
  startDesigns(hangs, null).map((it) => [`${hangs} ${it.id}`, it] as const),
);

describe('the designs for a first screen', () => {
  it('offers some for both ways to hang a screen', () => {
    const names = (hangs: Orientation) => startDesigns(hangs, null).map(({ id }) => id);
    expect(names('landscape')).toEqual(
      expect.arrayContaining(['dagschotel', 'happy-hour', 'korting', 'welkom', 'eigen-beeld']),
    );
    expect(names('portrait')).toEqual(
      expect.arrayContaining(['happy-hour', 'collectie', 'openingsuren', 'eigen-beeld']),
    );
    expect([...names('landscape'), ...names('portrait')]).not.toContain('menukaart');
  });

  it.each(cases)('%s is complete with a photo', (_, { name, design }) => {
    const { zones, ...rest } = fillIn(design, { texts: {}, photo });
    expect(needsPhoto({ zones, ...rest })).toBe(false);
    const body = { ...rest, name, zones: toSaveZones(zones) };
    expect(createLayoutSchema.safeParse(body).error).toBeUndefined();
  });

  it.each(cases)('%s keeps its letters with other words of the same length', (_, { design }) => {
    for (const { at, text } of textsIn(design)) {
      const other = text.replace(/[a-z]/g, 'e').replace(/[A-Z]/g, 'E');
      const before = design.zones[at]?.content;
      const after = fillIn(design, { texts: { [at]: other }, photo: null }).zones[at]?.content;
      expect(after).toEqual({ ...before, text: other });
    }
  });

  it('makes the letters smaller for a longer text', () => {
    const [first] = startDesigns('landscape', null);
    if (!first) throw new Error('No designs');
    const at = first.design.zones.findIndex(({ name }) => name === 'Titel');
    const sizeWith = (text: string) => {
      const { content } =
        fillIn(first.design, { texts: { [at]: text }, photo: null }).zones[at] ?? {};
      return content?.type === 'text' ? content.size : 0;
    };
    expect(sizeWith('Suggestie')).toBe(sizeWith('Dagschotel'));
    expect(sizeWith('Suggesties van onze chef')).toBeLessThan(sizeWith('Dagschotel'));
    expect(sizeWith('W'.repeat(200))).toBeGreaterThanOrEqual(16);
  });
});
