import { expect, it } from 'vitest';
import { isRobot, readBrowser, readLanguage } from './browser.js';

const WEBKIT = 'AppleWebKit/537.36 (KHTML, like Gecko)';

it.each([
  [`(Windows NT 10.0; Win64; x64) ${WEBKIT} Chrome/148.0 Safari/537.36`, 'computer Chrome Windows'],
  [
    `(Windows NT 10.0; Win64; x64) ${WEBKIT} Chrome/148.0 Safari/537.36 Edg/148.0`,
    'computer Edge Windows',
  ],
  ['(X11; Linux x86_64; rv:150.0) Gecko/20100101 Firefox/150.0', 'computer Firefox Linux'],
  [
    `(Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15`,
    'computer Safari macOS',
  ],
  [
    '(iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 CriOS/148.0 Mobile/15E148 Safari/604.1',
    'phone Chrome iOS',
  ],
  [
    `(Linux; Android 15; Pixel 9) ${WEBKIT} Chrome/148.0 Mobile Safari/537.36`,
    'phone Chrome Android',
  ],
  [
    `(Linux; Android 15; SM-X710) ${WEBKIT} SamsungBrowser/29.0 Chrome/140.0 Safari/537.36`,
    'tablet Samsung Internet Android',
  ],
  [
    '(iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 [FBAN/FBIOS;FBAV/540.0]',
    'phone Facebook iOS',
  ],
  ['something new', 'computer other other'],
])('reads %s', (userAgent, expected) => {
  const { device, browser, system } = readBrowser(`Mozilla/5.0 ${userAgent}`);
  expect(`${device} ${browser} ${system}`).toBe(expected);
});

it('knows robots', () => {
  expect(isRobot('Mozilla/5.0 (compatible; Googlebot/2.1)')).toBe(true);
  expect(isRobot('Mozilla/5.0 (X11; Linux x86_64) Firefox/150.0')).toBe(false);
});

it.each([
  ['nl-BE,nl;q=0.9,en;q=0.8', 'nl'],
  ['FR', 'fr'],
  ['*', ''],
  ['', ''],
  ['nonsense', ''],
])('takes the preferred language from %j', (header, language) => {
  expect(readLanguage(header)).toBe(language);
});
