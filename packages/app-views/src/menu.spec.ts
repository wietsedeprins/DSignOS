import type { MenuData, PromotionOnScreen, ScreenApp } from '@dsignos/contracts';
import { describe, expect, it } from 'vitest';
import { describeApp } from './describe.js';
import { isRunning, pricesNow } from './menu.js';
import { textOf } from './node.js';

const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];
const promotion = (changes: Partial<PromotionOnScreen> = {}): PromotionOnScreen => ({
  ...{ name: 'Happy hour', discount: { type: 'percent', percent: 50 }, weekdays: EVERY_DAY },
  ...{ startTime: '17:00', endTime: '19:00', firstDate: null, lastDate: null },
  ...changes,
});

describe('a promotion runs', () => {
  // 29 December 2026 is a Tuesday.
  const at = (time: string, date = '2026-12-29') => `${date}T${time}`;

  it('from its start up to its end, on its days and dates', () => {
    const happy = promotion({ weekdays: [2], firstDate: '2026-12-29', lastDate: '2027-01-05' });
    expect(isRunning(happy, at('16:59'))).toBe(false);
    expect(isRunning(happy, at('17:00'))).toBe(true);
    expect(isRunning(happy, at('18:59'))).toBe(true);
    expect(isRunning(happy, at('19:00'))).toBe(false);
    expect(isRunning(happy, at('18:00', '2026-12-30'))).toBe(false);
    expect(isRunning(happy, at('18:00', '2026-12-22'))).toBe(false);
    expect(isRunning(happy, at('18:00', '2027-01-05'))).toBe(true);
    expect(isRunning(happy, at('18:00', '2027-01-12'))).toBe(false);
  });

  it('past midnight, as part of the day on which it began', () => {
    const late = promotion({ weekdays: [2], startTime: '22:00', endTime: '02:00' });
    const last = { ...late, lastDate: '2026-12-29' };
    expect(isRunning(late, at('01:00'))).toBe(false);
    expect(isRunning(late, at('22:00'))).toBe(true);
    expect(isRunning(last, at('01:59', '2026-12-30'))).toBe(true);
    expect(isRunning(last, at('02:00', '2026-12-30'))).toBe(false);
    expect(isRunning(late, at('22:00', '2026-12-30'))).toBe(false);
  });

  it('a whole day from midnight to midnight', () => {
    const all = promotion({ weekdays: [2], startTime: '00:00', endTime: '00:00' });
    expect(isRunning(all, at('00:00'))).toBe(true);
    expect(isRunning(all, at('23:59'))).toBe(true);
    expect(isRunning(all, at('00:00', '2026-12-30'))).toBe(false);
  });
});

describe('the price', () => {
  const NOW = '2026-12-29T18:00';
  const prices = [
    { label: '25 cl', cents: 325 },
    { label: '50 cl', cents: 600 },
  ];
  const now = (...promotions: PromotionOnScreen[]) =>
    pricesNow({ prices, promotions: promotions.map((_, index) => index) }, promotions, NOW);
  const cents = (...promotions: PromotionOnScreen[]) =>
    now(...promotions).prices.map((price) => price.cents);

  it('is lower by a part, by an amount, or a fixed one, but never higher or below zero', () => {
    expect(cents(promotion({ discount: { type: 'percent', percent: 50 } }))).toEqual([163, 300]);
    expect(cents(promotion({ discount: { type: 'amount', cents: 400 } }))).toEqual([0, 200]);
    const fixed = now(promotion({ discount: { type: 'price', cents: 400 } }));
    expect(fixed.prices).toMatchObject([
      { cents: 325, was: null },
      { cents: 400, was: 600 },
    ]);
    // Something that changes nothing is not announced.
    const useless = promotion({ discount: { type: 'price', cents: 900 } });
    expect(now(useless)).toMatchObject({ labels: [], prices: [{ was: null }, { was: null }] });
  });

  it('follows the best offer, without adding them up', () => {
    const small = promotion({ name: 'Klein', discount: { type: 'percent', percent: 10 } });
    const large = promotion({ name: 'Groot', discount: { type: 'percent', percent: 20 } });
    const text = promotion({ name: '1 + 1 gratis', discount: { type: 'none' } });
    const over = promotion({ name: 'Voorbij', endTime: '17:30' });
    expect(cents(small, large, over)).toEqual([260, 480]);
    expect(now(small, large, text, over).labels).toEqual(['Groot', '1 + 1 gratis']);
  });
});

describe('the menu', () => {
  const settings = {
    ...{ language: 'nl', color: '#ffffff', accent: '#ffffff', background: null, title: 'Kaart' },
    ...{ categoryIds: ['00000000-0000-4000-8000-000000000000'], columns: 2, soldOut: 'strike' },
    ...{ showDescriptions: true, showAllergens: true },
  } as const;
  const product = { description: '', allergens: [], soldOut: false, promotions: [] };
  const data: MenuData = {
    type: 'menu',
    promotions: [promotion()],
    categories: [
      {
        name: 'Bier',
        products: [
          { ...product, name: 'Pils', prices: [{ label: '', cents: 300 }], promotions: [0] },
        ],
      },
      {
        name: 'Soep',
        products: [
          {
            ...{ ...product, name: 'Tomaat', description: 'Met room', soldOut: true },
            ...{ prices: [{ label: '', cents: 650 }], allergens: ['milk', 'celery'] },
          },
        ],
      },
    ],
  };
  const show = (now: string, changes: object = {}, shown: MenuData | null = data) => {
    const app = { type: 'menu', settings: { ...settings, ...changes } } as ScreenApp;
    const moment = { now: Date.parse(now), timezone: 'Europe/Brussels', data: shown };
    const node = describeApp(app, moment);
    return node && textOf(node).replaceAll('\u00a0', ' ');
  };

  it('changes its prices by the clock of the screen', () => {
    const soup = 'Soep Tomaat Uitverkocht Met room Bevat: melk, selderij';
    expect(show('2026-12-29T15:59:59Z')).toBe(`Kaart Bier Pils € 3,00 ${soup}`);
    expect(show('2026-12-29T16:00:00Z')).toBe(`Kaart Bier Pils Happy hour € 3,00 € 1,50 ${soup}`);
    expect(show('2026-12-29T18:00:00Z')).toBe(`Kaart Bier Pils € 3,00 ${soup}`);
  });

  it('can hide what is sold out, with a category that then is empty', () => {
    const hide = { soldOut: 'hide', title: '' };
    expect(show('2026-12-29T10:00:00Z', hide)).toBe('Bier Pils € 3,00');
    const [, soup] = data.categories;
    const onlySoup = { ...data, categories: soup ? [soup] : [] };
    expect(show('2026-12-29T10:00:00Z', hide, onlySoup)).toBeNull();
    expect(show('2026-12-29T10:00:00Z', {}, null)).toBeNull();
  });

  it('asks people to ask when allergens were not filled in', () => {
    const unknown = structuredClone(data);
    for (const { products } of unknown.categories) for (const it of products) it.allergens = null;
    const note = 'Vraag ons gerust naar allergenen.';
    expect(show('2026-12-29T10:00:00Z', {}, unknown)).toContain(note);
    expect(show('2026-12-29T10:00:00Z', { showAllergens: false }, unknown)).not.toContain(note);
    expect(show('2026-12-29T10:00:00Z')).not.toContain(note);
  });
});
