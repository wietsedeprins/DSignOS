import { expect, it } from 'vitest';
import { amountText, parseAmount, parsePrices } from './prices';

it.each([
  ['3,5', 350],
  ['€ 3.50', 350],
  ['12 €', 1200],
  ['0,29', 29],
  ['1.250', 125_000],
  ['1.250,99', 125_099],
  ['1250,00', 125_000],
  ['', null],
  ['-3', null],
  ['3,505', null],
  ['dagprijs', null],
])('reads the amount %j', (text, cents) => {
  expect(parseAmount(text)).toBe(cents);
});

it('reads several prices with a label', () => {
  expect(parsePrices('25 cl 3,00 | 50 cl: € 5,50')).toEqual([
    { label: '25 cl', cents: 300 },
    { label: '50 cl', cents: 550 },
  ]);
  expect(parsePrices('Fles 75 12,50')).toEqual([{ label: 'Fles 75', cents: 1250 }]);
  expect(parsePrices('3,50')).toEqual([{ label: '', cents: 350 }]);
  expect(parsePrices('Groot 1.250,00')).toEqual([{ label: 'Groot', cents: 125_000 }]);
  expect(parsePrices('')).toEqual([]);
  expect(parsePrices('25 cl 3,00 | dagprijs')).toBeNull();
});

it('writes an amount that it can read again', () => {
  expect(amountText(5)).toBe('0,05');
  expect(parseAmount(amountText(123_456))).toBe(123_456);
});
