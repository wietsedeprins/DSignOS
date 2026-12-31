import {
  type Allergen,
  allergenSchema,
  type Catalog,
  type ImportRow,
  importRowSchema,
  MAX_PRICES,
  nameKey,
  type Price,
} from '@dsignos/contracts';
import { ALLERGEN_LABELS } from './labels';
import { amountText, parsePrices } from './prices';
import type { Cell } from './spreadsheet';

export interface ImportPlan {
  rows: ImportRow[];
  /** `line` as the spreadsheet numbers it. */
  problems: { line: number; text: string }[];
}

type Field = 'category' | 'name' | 'description' | 'prices' | 'allergens' | 'soldOut';

/** How a heading starts. The first that fits counts, so `Productgroep` is no product. */
const HEADINGS: [RegExp, Field][] = [
  [/^(categor|rubriek|product ?groep|groep)/, 'category'],
  [/^(naam|name|nom|product|gerecht|artikel)/, 'name'],
  [/^(omschrijving|beschrijving|description|uitleg)/, 'description'],
  [/^(prijs|prijzen|price|prix)/, 'prices'],
  [/^allerg/, 'allergens'],
  [/^(uitverkocht|sold ?out)/, 'soldOut'],
];

/** Other ways to write them than in `ALLERGEN_LABELS`. */
const SYNONYMS: Record<Allergen, string[]> = {
  gluten: ['glutenbevattende granen', 'tarwe'],
  crustaceans: ['schaaldier', 'schaal- en schelpdieren'],
  eggs: ['eieren', 'egg'],
  fish: ['vissen'],
  peanuts: ["pinda's", 'pinda’s', 'aardnoten', 'peanut'],
  soy: ['sojabonen', 'soya'],
  milk: ['lactose', 'zuivel'],
  nuts: ['noot', 'schaalvruchten'],
  celery: ['selder'],
  mustard: [],
  sesame: ['sesamzaad'],
  sulphites: ['sulfieten', 'zwaveldioxide', 'sulfites'],
  lupin: [],
  molluscs: ['weekdier', 'schelpdieren'],
};
const ALLERGENS = new Map(
  allergenSchema.options.flatMap((allergen) =>
    [allergen, ALLERGEN_LABELS[allergen], ...SYNONYMS[allergen]].map((word) => [
      nameKey(word),
      allergen,
    ]),
  ),
);
const NONE = ['geen', 'none', 'aucun', '-'];
const YES = ['ja', 'x', 'yes', 'oui', 'true', 'waar', '1'];
const NO = ['nee', 'neen', 'no', 'non', 'false', 'onwaar', '0'];

const textOf = (cell: Cell | undefined): string => String(cell ?? '').trim();

/** Turns a sheet into products. Null when it has no headings that say which column is which. */
export function planImport(sheet: Cell[][]): ImportPlan | null {
  const headingsOf = (row: Cell[]) =>
    row.map((cell) => {
      const heading = nameKey(textOf(cell));
      return HEADINGS.find(([start]) => start.test(heading))?.[1];
    });
  const top = sheet.findIndex((row) => {
    const found = headingsOf(row);
    return found.includes('name') && found.includes('category');
  });
  const headings = sheet[top];
  if (!headings) return null;
  const columns = headingsOf(headings);
  const priceColumns = columns.flatMap((field, index) =>
    field === 'prices' ? [{ index, label: priceLabel(textOf(headings[index])) }] : [],
  );
  const columnOf = (field: Field) => columns.indexOf(field);

  const plan: ImportPlan = { rows: [], problems: [] };
  const seen = new Set<string>();
  let category = '';
  sheet.slice(top + 1).forEach((cells, index) => {
    if (cells.every((cell) => textOf(cell) === '')) return;
    const line = top + index + 2;
    const problem = (text: string) => plan.problems.push({ line, text });
    const read = (field: Field) => plain(textOf(cells[columnOf(field)]));
    // Many people write the category only once, above or beside the first product.
    category = read('category') || category;
    const name = read('name');
    if (name === '') {
      if (read('category') === '') problem('De naam ontbreekt.');
      return;
    }
    if (category === '') return void problem(`${name}: de categorie ontbreekt.`);

    const prices = pricesIn(cells, priceColumns);
    if (typeof prices === 'string') return void problem(`${name}: ${prices}`);
    const allergens = allergensIn(read('allergens'));
    if (typeof allergens === 'string') return void problem(`${name}: ${allergens}`);
    const soldOut = nameKey(read('soldOut'));
    if (soldOut !== '' && !YES.includes(soldOut) && !NO.includes(soldOut)) {
      return void problem(`${name}: schrijf ja of nee bij uitverkocht.`);
    }
    const description = read('description');
    const { data, error } = importRowSchema.safeParse({
      ...{ category, name },
      // An empty cell changes nothing.
      ...(description !== '' && { description }),
      ...(prices.length > 0 && { prices }),
      ...(allergens && { allergens }),
      ...(soldOut !== '' && { soldOut: YES.includes(soldOut) }),
    });
    if (!data) return void problem(`${name}: ${PROBLEMS[String(error.issues[0]?.path[0])] ?? ''}`);
    const key = JSON.stringify([category, name].map(nameKey));
    if (seen.has(key)) return void problem(`${name}: staat twee keer in ${category}.`);
    seen.add(key);
    plan.rows.push(data);
  });
  return plan;
}

const PROBLEMS: Record<string, string> = {
  category: 'de naam van de categorie is te lang.',
  name: 'de naam is te lang.',
  description: 'de omschrijving is langer dan 300 tekens.',
  prices: `gebruik hoogstens ${MAX_PRICES} prijzen, elk met een eigen korte naam.`,
};

/** `Prijs 50 cl` is the price of 50 cl, but `Prijs (€)` and `Prijs incl. btw` name nothing. */
const priceLabel = (heading: string): string =>
  heading
    .replace(/^\S+\s*/, '')
    .replace(/\(?(incl|€|eur).*$/i, '')
    .trim();

function pricesIn(cells: Cell[], columns: { index: number; label: string }[]): Price[] | string {
  const prices: Price[] = [];
  for (const { index, label } of columns) {
    const cell = cells[index] ?? '';
    const found =
      typeof cell === 'number' ? [{ label: '', cents: Math.round(cell * 100) }] : parsePrices(cell);
    if (!found || found.some(({ cents }) => cents < 0)) return `“${cell}” is geen prijs.`;
    prices.push(...found.map((price) => ({ ...price, label: price.label || label })));
  }
  return prices;
}

/** Null for an empty cell. A word that we do not know must never be left out in silence. */
function allergensIn(text: string): Allergen[] | null | string {
  if (text === '') return null;
  if (NONE.includes(nameKey(text))) return [];
  const words = text.split(/[,;/|\n]/).filter((word) => word.trim() !== '');
  const unknown = words.find((word) => !ALLERGENS.has(nameKey(word)));
  if (unknown !== undefined) return `het allergeen “${unknown.trim()}” kennen we niet.`;
  return words.flatMap((word) => ALLERGENS.get(nameKey(word)) ?? []);
}

const FORMULA = /^[=+\-@\t]/;
/** The other way around of `safe`. */
const plain = (text: string) => (/^'[=+\-@\t]/.test(text) ? text.slice(1) : text);
/** Excel would run text that starts like a formula. */
const safe = (text: string) => (FORMULA.test(text) ? `'${text}` : text);

/** A CSV file that Excel in Belgium opens, and that can be imported again. */
export function catalogCsv({ categories }: Pick<Catalog, 'categories'>): string {
  const rows = categories.flatMap(({ name: category, products }) =>
    products.map(({ name, description, prices, allergens, soldOut }) => [
      ...[category, name, description],
      prices.map(({ label, cents }) => `${label} ${amountText(cents)}`.trim()).join(' | '),
      allergens === null
        ? ''
        : allergens.map((it) => ALLERGEN_LABELS[it]).join(', ') || NONE[0] || '',
      soldOut ? 'ja' : 'nee',
    ]),
  );
  const quote = (text: string) =>
    /[";\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  const titles = ['Categorie', 'Naam', 'Omschrijving', 'Prijs', 'Allergenen', 'Uitverkocht'];
  return (
    '\ufeff' +
    [titles, ...rows].map((row) => row.map((it) => quote(safe(it))).join(';')).join('\r\n')
  );
}
