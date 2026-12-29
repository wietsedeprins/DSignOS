import type { AppMoment } from './describe.js';
import type { AppOf, CatalogData } from '@dsignos/contracts';
import { describe, expect, it } from 'vitest';
import { turnedBack, canBrowse, describePlace } from './browse.js';
import { type Node, type Place, textOf } from './node.js';

const LOOK = { language: 'nl', color: '#ffffff', accent: '#ffcc00', background: null } as const;
const app = (changes: Partial<AppOf<'catalog'>['settings']> = {}): AppOf<'catalog'> => ({
  type: 'catalog',
  settings: {
    ...{ ...LOOK, title: 'Toonzaal', categoryIds: [], soldOut: 'strike' },
    ...{ showPrices: true, showAllergens: false, ...changes },
  },
});
const product = (name: string, changes: object = {}) => ({
  ...{ name, description: '', prices: [{ label: '', cents: 10_000 }], allergens: null },
  ...{ soldOut: false, promotions: [], photoId: null, ...changes },
});
const pictures = [{ mediaId: 'photo', url: '/media/photo' }];
const data = (...categories: CatalogData['categories']): AppMoment => ({
  ...{ now: Date.parse('2026-12-29T17:00:00Z'), timezone: 'Europe/Brussels' },
  data: { type: 'catalog', categories, promotions: [] },
});
const FURNITURE = data(
  { name: 'Zetels', products: [product('Kruk'), product('Sofa', { photoId: 'photo' })] },
  { name: 'Lampen', products: [product('Spot', { soldOut: true })] },
);
/** Every touch that a page offers. */
const pressesOf = (node: Node): Place[] => [
  ...(node.press ? [node.press] : []),
  ...node.children.flatMap((it) =>
    typeof it === 'object' && 'children' in it ? pressesOf(it) : [],
  ),
];
const at = (place: Place, settings = app(), moment = FURNITURE) =>
  describePlace(settings, place, moment, pictures);

describe('a catalogue', () => {
  it('leads from categories to products and back', () => {
    const start = at({ page: 'categories' });
    expect(start && textOf(start)).toBe('Toonzaal Zetels L Lampen');
    // The first photo in it is its face.
    expect(JSON.stringify(start)).toContain('/media/photo');
    expect(start && pressesOf(start)).toEqual([
      { page: 'products', category: 'Zetels' },
      { page: 'products', category: 'Lampen' },
    ]);
    const list = at({ page: 'products', category: 'Zetels' });
    expect(list && pressesOf(list)).toEqual([
      { page: 'categories' },
      { page: 'product', category: 'Zetels', product: 'Kruk' },
      { page: 'product', category: 'Zetels', product: 'Sofa' },
    ]);
    const sofa = at({ page: 'product', category: 'Zetels', product: 'Sofa' });
    expect(sofa && textOf(sofa)).toMatch(/Zetels Sofa.*100,00/);
    expect(sofa && pressesOf(sofa)).toEqual([
      { page: 'products', category: 'Zetels' },
      { page: 'product', category: 'Zetels', product: 'Kruk' },
    ]);
  });

  it('skips the choice between one category, and what is hidden', () => {
    const hidden = app({ soldOut: 'hide' });
    const list = at({ page: 'products', category: 'Zetels' }, hidden);
    expect(list && pressesOf(list)[0]).toMatchObject({ page: 'product' });
    expect(at({ page: 'products', category: 'Lampen' }, hidden)).toBeNull();
    const lamps = data({ name: 'Lampen', products: [product('Spot', { soldOut: true })] });
    expect(canBrowse(hidden, lamps, [])).toBe(false);
    expect(canBrowse(app(), lamps, [])).toBe(true);
    expect(canBrowse(app(), { ...lamps, data: null }, [])).toBe(false);
  });

  it('says that something is sold out, and can leave out the prices', () => {
    const lamp = { page: 'product', category: 'Lampen', product: 'Spot' } as const;
    const found = at(lamp);
    expect(found && textOf(found)).toBe('Lampen S Spot Uitverkocht');
    const stool = at({ page: 'products', category: 'Zetels' }, app({ showPrices: false }));
    expect(stool && textOf(stool)).toBe('Zetels K Kruk Sofa');
    expect(at({ page: 'product', category: 'Zetels', product: 'Weg' })).toBeNull();
  });
});

it('leafs through an album', () => {
  const album: AppOf<'album'> = {
    type: 'album',
    settings: { ...LOOK, mediaIds: [], autoSeconds: 0 },
  };
  const pages = ['a', 'b', 'c'].map((mediaId) => ({ mediaId, url: `/${mediaId}` }));
  const page = (index: number) =>
    describePlace(album, { page: 'picture', index }, { ...FURNITURE, data: null }, pages);
  const presses = [0, 1, 2].map((index) => pressesOf(page(index) as Node));
  expect(presses).toEqual([
    [{ page: 'picture', index: 1 }],
    [
      { page: 'picture', index: 0 },
      { page: 'picture', index: 2 },
    ],
    [{ page: 'picture', index: 1 }],
  ]);
  expect(textOf(page(1) as Node)).toBe('2 / 3');
  expect(page(3)).toBeNull();
  expect(canBrowse(album, FURNITURE, [])).toBe(false);
});

it('knows which way a finger went on a screen that is turned', () => {
  const round = (rotation: number) => {
    const { x, y } = turnedBack(0, 100, rotation);
    return [Math.round(x), Math.round(y)].map((value) => value || 0);
  };
  expect([0, 90, 180, 270].map(round)).toEqual([
    [0, 100],
    [100, 0],
    [0, -100],
    [-100, 0],
  ]);
});
