import type { AppOf, Discount, MenuData, Price, PromotionOnScreen } from '@dsignos/contracts';
import { addDays, toLocal, weekdayOf } from '@dsignos/scheduling';
import type { AppMoment } from './describe.js';
import { box, type Node } from './node.js';
import { LOCALES, WORDS } from './words.js';

type Product = MenuData['categories'][number]['products'][number];

/**
 * Whether a promotion runs when clocks show `local`, such as `2026-12-31T17:05`. It is about what
 * people see on the clock, so the end of summer time needs no attention.
 */
export function isRunning(promotion: PromotionOnScreen, local: string): boolean {
  const { weekdays, startTime, endTime, firstDate, lastDate } = promotion;
  const [today, time] = [local.slice(0, 10), local.slice(11, 16)];
  const startsOn = (date: string) =>
    weekdays.includes(weekdayOf(date)) &&
    (firstDate === null || date >= firstDate) &&
    (lastDate === null || date <= lastDate);
  if (startTime < endTime) return startsOn(today) && time >= startTime && time < endTime;
  return (startsOn(today) && time >= startTime) || (startsOn(addDays(today, -1)) && time < endTime);
}

function reduced(cents: number, discount: Discount): number {
  switch (discount.type) {
    case 'percent':
      return Math.round((cents * (100 - discount.percent)) / 100);
    case 'amount':
      return Math.max(0, cents - discount.cents);
    case 'price':
      return Math.min(cents, discount.cents);
    case 'none':
      return cents;
  }
}

const total = (prices: Price[]) => prices.reduce((sum, { cents }) => sum + cents, 0);

/**
 * What something costs now. Discounts are never added up: the best one for the customer counts, and
 * the first of two that are as good.
 */
export function pricesNow(
  { prices, promotions: indexes }: Pick<Product, 'prices' | 'promotions'>,
  promotions: PromotionOnScreen[],
  local: string,
): { prices: (Price & { was: number | null })[]; labels: string[] } {
  const running = indexes
    .flatMap((index) => promotions[index] ?? [])
    .filter((promotion) => isRunning(promotion, local));
  let best = prices;
  let winner: string | null = null;
  for (const { name, discount } of running) {
    const next = prices.map((price) => ({ ...price, cents: reduced(price.cents, discount) }));
    if (total(next) < total(best)) [best, winner] = [next, name];
  }
  const texts = running.filter(({ discount }) => discount.type === 'none').map(({ name }) => name);
  return {
    prices: best.map((price, index) => {
      const normal = prices[index]?.cents ?? price.cents;
      return { ...price, was: normal === price.cents ? null : normal };
    }),
    labels: [...new Set([...(winner === null ? [] : [winner]), ...texts])],
  };
}

/** Null without anything to show, such as a menu of which everything is hidden. */
export function menu(
  settings: AppOf<'menu'>['settings'],
  { now, timezone, data }: AppMoment,
): Node | null {
  if (data?.type !== 'menu') return null;
  const { language, columns, showDescriptions, showAllergens, soldOut } = settings;
  const words = WORDS[language];
  const local = toLocal(new Date(now), timezone);
  const euro = new Intl.NumberFormat(LOCALES[language], { style: 'currency', currency: 'EUR' });
  const amount = (cents: number) => euro.format(cents / 100);

  const dish = (product: Product): Node => {
    const { prices, labels } = pricesNow(product, data.promotions, local);
    const { name, description, allergens } = product;
    const right = product.soldOut
      ? box('gone', words.soldOut)
      : box(
          'prices',
          ...prices.map(({ label, cents, was }) =>
            box(
              'price',
              label ? box('size', label) : null,
              was === null ? null : box('was', amount(was)),
              box(was === null ? 'now' : 'now lower', amount(cents)),
            ),
          ),
        );
    return box(
      product.soldOut ? 'dish sold-out' : 'dish',
      box(
        'line',
        box(
          'name',
          box('name-text', name),
          ...(product.soldOut ? [] : labels.map((label) => box('badge', label))),
        ),
        right,
      ),
      showDescriptions && description ? box('about', description) : null,
      showAllergens && allergens && allergens.length > 0
        ? box(
            'allergens',
            `${words.contains}: ${allergens.map((it) => words.allergens[it]).join(', ')}`,
          )
        : null,
    );
  };

  const shown = data.categories
    .map(({ name, products }) => ({
      name,
      products: products.filter((product) => soldOut === 'strike' || !product.soldOut),
    }))
    .filter(({ products }) => products.length > 0);
  if (shown.length === 0) return null;
  // Saying nothing would look as if there are none in it.
  const isUnknown = shown.some(({ products }) => products.some(({ allergens }) => !allergens));
  return box(
    'menu',
    settings.title ? box('title', settings.title) : null,
    box(
      `sections columns-${columns}`,
      ...shown.flatMap(({ name, products }) => [box('heading', name), ...products.map(dish)]),
    ),
    showAllergens && isUnknown ? box('ask', words.askAllergens) : null,
  );
}
