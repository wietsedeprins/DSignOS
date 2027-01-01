/** What a browser says about itself with every request, as far as it is worth counting. */
export interface Browser {
  device: 'phone' | 'tablet' | 'computer';
  browser: string;
  system: string;
}

const ROBOT = /bot|crawl|spider|slurp|preview|headless|lighthouse/i;
export const isRobot = (userAgent: string): boolean => ROBOT.test(userAgent);

const OTHER = 'other';
const first = (names: [string, RegExp][], userAgent: string) =>
  names.find(([, pattern]) => pattern.test(userAgent))?.[0] ?? OTHER;

/** In this order, because most browsers also name the ones below them. */
const BROWSERS: [string, RegExp][] = [
  // The browser inside an app, where a link in a message opens.
  ['Facebook', /FBAN|FBAV/],
  ['Instagram', /Instagram/],
  ['Edge', /Edg(e|A|iOS)?\//],
  ['Samsung Internet', /SamsungBrowser/],
  ['Opera', /OPR\//],
  ['Firefox', /Firefox|FxiOS/],
  ['Chrome', /Chrome|CriOS/],
  ['Safari', /Safari/],
];
const SYSTEMS: [string, RegExp][] = [
  ['iOS', /iPhone|iPad|iPod/],
  ['Android', /Android/],
  ['Windows', /Windows/],
  ['macOS', /Macintosh/],
  ['ChromeOS', /CrOS/],
  ['Linux', /Linux/],
];

export const readBrowser = (userAgent: string): Browser => ({
  device: /iPad|Tablet|Android(?!.*Mobile)/.test(userAgent)
    ? 'tablet'
    : /Mobi|iPhone|Android/.test(userAgent)
      ? 'phone'
      : 'computer',
  browser: first(BROWSERS, userAgent),
  system: first(SYSTEMS, userAgent),
});

/** The language that the visitor prefers, without the country. Empty when it is not clear. */
export const readLanguage = (acceptLanguage: string): string =>
  /^\s*([a-z]{2,3})(?![a-z])/i.exec(acceptLanguage)?.[1]?.toLowerCase() ?? '';
