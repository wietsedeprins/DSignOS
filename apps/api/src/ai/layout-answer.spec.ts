import {
  type App,
  type Brand,
  contrast,
  type LayoutProposal,
  type Media,
  type TextElement,
} from '@dsignos/contracts';
import { describe, expect, it } from 'vitest';
import { fittingSize, type LayoutAnswer, toProposal } from './layout-answer.js';
import { numbersIn } from './text-writer.service.js';

const SIZE = { width: 1920, height: 1080 };
const brand: Brand = {
  ...{ colors: ['#114477'], logo: null, headingFont: 'oswald', bodyFont: 'lora', fonts: [] },
};
type Part<T> = Extract<LayoutAnswer['parts'][number], { type: T }>;
const box = { name: 'Deel', x: 100, y: 100, width: 800, height: 200 };
const text = (changes: Partial<Part<'text'>> = {}): Part<'text'> => ({
  ...{ type: 'text', ...box, text: 'Dagsoep', font: 'heading', size: 100, bold: true },
  ...{ italic: false, color: '#ffffff', align: 'left', vertical: 'top', ...changes },
});
const shape = (changes: Partial<Part<'shape'>> = {}): Part<'shape'> => ({
  ...{ type: 'shape', ...box, shape: 'rectangle', color: '#ffffff', opacity: 100, radius: 0 },
  ...changes,
});
const place = (changes: Partial<Part<'place'>> = {}): Part<'place'> => ({
  ...{ type: 'place', ...box, fit: 'cover', app: null, ...changes },
});
const propose = (parts: LayoutAnswer['parts'], known: object = {}, background = '#000000') =>
  toProposal({ name: 'Bord', background, parts }, SIZE, { brand, apps: new Map(), ...known });
const textIn = (proposal: LayoutProposal | null) =>
  proposal?.zones.map(({ content }) => content).find((it) => it?.type === 'text') as TextElement;

describe('a proposal', () => {
  it('takes over what is right, with the fonts of the house style', () => {
    const proposal = propose([place(), text({ y: 500 }), text({ y: 800, font: 'body' })]);
    expect(proposal).toMatchObject({ ...SIZE, name: 'Bord', background: '#000000' });
    expect(proposal?.zones).toMatchObject([
      { name: 'Deel', x: 100, fit: 'cover', lock: 'none', content: null },
      { content: { type: 'text', font: 'oswald', size: 100, color: '#ffffff' } },
      { content: { font: 'lora' } },
    ]);
  });

  it('keeps everything on the canvas, whatever the numbers are', () => {
    const wild = [
      place({ x: -50, y: 2000, width: 9999, height: -3 }),
      shape({ x: 1919.6, y: Number.NaN, width: 1e9, height: 0.2, opacity: 0, radius: -5 }),
      text({ x: 1800, width: 5000, size: 1e6 }),
    ];
    const { zones = [] } = propose(wild) ?? {};
    expect(zones).toHaveLength(3);
    for (const { x, y, width, height } of zones) {
      expect(Math.min(x, y)).toBeGreaterThanOrEqual(0);
      expect(x + width).toBeLessThanOrEqual(SIZE.width);
      expect(y + height).toBeLessThanOrEqual(SIZE.height);
    }
  });

  it('makes a text smaller until it fits', () => {
    const size = { width: 800, height: 200 };
    expect(fittingSize('Dagsoep', 100, size)).toBe(100);
    const long = 'Verse tomatensoep met balletjes en brood van de bakker om de hoek';
    const fitting = fittingSize(long, 100, size);
    expect(fitting).toBeLessThan(80);
    expect(fitting).toBeGreaterThan(40);
    expect(fittingSize('Openingsuren', 300, { width: 400, height: 900 })).toBeLessThan(56);
    expect(fittingSize('x'.repeat(900), 50, { width: 40, height: 40 })).toBe(14);
  });

  it('gives a text a color that can be read on what is behind it', () => {
    expect(textIn(propose([text({ color: '#111111' })])).color).toBe('#ffffff');
    expect(textIn(propose([shape(), text()])).color).toBe('#111111');
    // Only what is really behind it counts.
    expect(textIn(propose([shape({ y: 600 }), text()])).color).toBe('#ffffff');
    expect(textIn(propose([text(), shape()])).color).toBe('#ffffff');
  });

  it('puts a box behind a text on a photo, unless there is a shape between them', () => {
    const onPhoto = textIn(propose([place(), text()]));
    expect(onPhoto.background).toBe('#000000');
    expect(contrast(onPhoto.color, onPhoto.background ?? '')).toBeGreaterThan(3);
    expect(textIn(propose([place(), shape(), text()]))).toMatchObject({
      ...{ background: null, color: '#111111' },
    });
  });

  it('only has a logo and apps that the customer has', () => {
    const app = { id: '3b241101-e2bb-4255-8caf-4136c566a962', name: 'Kaart' } as App;
    const logo = { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', name: 'Logo' } as Media;
    const parts = [
      place({ app: 'app-1' }),
      place({ app: 'app-9' }),
      { type: 'logo' as const, ...box },
    ];
    const known = { apps: new Map([['app-1', app]]), brand: { ...brand, logo } };
    expect(propose(parts, known)?.zones.map(({ content }) => content)).toEqual([
      ...[{ type: 'app', app }, null, { type: 'media', media: logo }],
    ]);
    expect(propose(parts)?.zones.map(({ content }) => content)).toEqual([null, null]);
  });

  it('has no more parts than a layout can have, and is nothing without any', () => {
    const many = Array.from({ length: 60 }, () => [place(), text()]).flat();
    expect(propose(many)?.zones).toHaveLength(50);
    expect(propose([])).toBeNull();
    expect(propose([text({ text: '  ' })])).toBeNull();
  });

  it('replaces a color that is none', () => {
    const proposal = propose([shape({ color: 'red' })], {}, 'navy');
    expect(proposal).toMatchObject({
      ...{ background: '#114477', zones: [{ content: { color: '#114477' } }] },
    });
  });
});

it('compares numbers without caring how a language writes them', () => {
  expect(numbersIn('Soep € 3,50 om 08:00')).toBe(numbersIn('À 8h00 : soupe 3.50 €'));
  expect(numbersIn('Soep € 3,50')).not.toBe(numbersIn('Soep € 5,30'));
  expect(numbersIn('Vandaag open')).toBe('');
});
