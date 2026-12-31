import type { Catalog } from '@dsignos/contracts';
import { expect, it } from 'vitest';
import { catalogCsv, planImport } from './product-import';
import { parseCsv } from './spreadsheet';

it('reads products, whatever the order of the columns', () => {
  const plan = planImport([
    ['Onze kaart 2027'],
    [],
    ['Naam', 'Prijs (€)', 'Categorie', 'Allergenen', 'Uitverkocht', 'Opmerking'],
    ['Tomatensoep', 6.5, 'Soepen', 'Selderij, melk', '', 'x'],
    ['Pompoensoep', '€ 7,00', '', 'geen', 'ja'],
    [],
    [2027, '', 'Wijn'],
  ]);
  expect(plan).toEqual({
    problems: [],
    rows: [
      {
        ...{ category: 'Soepen', name: 'Tomatensoep' },
        ...{ prices: [{ label: '', cents: 650 }], allergens: ['milk', 'celery'] },
      },
      {
        ...{ category: 'Soepen', name: 'Pompoensoep', soldOut: true },
        ...{ prices: [{ label: '', cents: 700 }], allergens: [] },
      },
      { category: 'Wijn', name: '2027' },
    ],
  });
});

it('reads several prices, in one column or in more', () => {
  const plan = planImport([
    ['Categorie', 'Product', 'Prijs 25 cl', 'Prijs 50 cl'],
    ['Bier', 'Pils', 3, '5,50'],
    ['Bier', 'Tripel', '33 cl 4,50 | 75 cl 11', ''],
  ]);
  expect(plan?.rows.map(({ prices }) => prices)).toEqual([
    [
      { label: '25 cl', cents: 300 },
      { label: '50 cl', cents: 550 },
    ],
    [
      { label: '33 cl', cents: 450 },
      { label: '75 cl', cents: 1100 },
    ],
  ]);
});

it('takes a line with only a category as a heading', () => {
  const plan = planImport([
    ['Categorie', 'Naam'],
    ['Bier', ''],
    ['', 'Pils'],
  ]);
  expect(plan).toEqual({ problems: [], rows: [{ category: 'Bier', name: 'Pils' }] });
});

it('names the line of what is wrong, and never drops an allergen in silence', () => {
  const plan = planImport([
    ['Categorie', 'Naam', 'Prijs', 'Allergenen', 'Uitverkocht'],
    ['Bier', 'Pils', 'dagprijs'],
    ['Bier', 'Kriek', 3, 'gluten, peper'],
    ['Bier', 'Tripel', 4, '', 'misschien'],
    ['Bier', 'Stout', -4],
    ['Bier', 'Blond', 4],
    ['bier', 'BLOND', 5],
    ['', '', 5],
  ]);
  expect(plan?.rows.map(({ name }) => name)).toEqual(['Blond']);
  expect(plan?.problems.map(({ line }) => line)).toEqual([2, 3, 4, 5, 7, 8]);
  expect(plan?.problems[1]?.text).toContain('“peper”');
});

it('needs headings', () => {
  expect(planImport([['Pils', 3]])).toBeNull();
  expect(planImport([])).toBeNull();
});

it('reads back what it wrote', () => {
  const product = { id: 'x', description: '', soldOut: false, photo: null };
  const catalog: Pick<Catalog, 'categories'> = {
    categories: [
      {
        ...{ id: 'x', name: 'Bier; en meer' },
        products: [
          {
            ...{ ...product, name: '=1+1 "gratis"', soldOut: true, allergens: [] },
            prices: [
              { label: '25 cl', cents: 300 },
              { label: '50 cl', cents: 123_456 },
            ],
          },
          { ...product, name: 'Kriek', prices: [], allergens: null },
        ],
      },
    ],
  };
  const csv = catalogCsv(catalog);
  expect(csv).toContain(`'=1+1`);
  const [first, second] = catalog.categories[0]?.products ?? [];
  expect(planImport(parseCsv(csv.slice(1)))).toEqual({
    problems: [],
    rows: [
      {
        ...{ category: 'Bier; en meer', name: first?.name, soldOut: true },
        ...{ prices: first?.prices, allergens: [] },
      },
      { category: 'Bier; en meer', name: second?.name, soldOut: false },
    ],
  });
});

it('reads CSV with quotes, and with another separator', () => {
  expect(parseCsv('a,b\r\n"1,5","zeg ""ja""\nof nee"\r\n')).toEqual([
    ['a', 'b'],
    ['1,5', 'zeg "ja"\nof nee'],
  ]);
  expect(parseCsv('a;b\n1,5;')).toEqual([
    ['a', 'b'],
    ['1,5', ''],
  ]);
});
