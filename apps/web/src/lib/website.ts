import {
  DURATION_STEPS,
  OTHER_VALUES,
  type WebsiteOrigins,
  type WebsiteStep,
} from '@dsignos/contracts';

/** What a row of numbers of the website is called. Whatever has no name here, is shown as it is. */
const NAMES = {
  source: {
    '': 'Rechtstreeks (adres getypt, QR-code, mail of onbekend)',
    [OTHER_VALUES]: 'Andere websites',
  },
  campaign: { [OTHER_VALUES]: 'Andere campagnes' },
  page: { '/': 'Startpagina', '/privacy.html': 'Privacy' },
  section: {
    horeca: 'Horeca',
    winkels: 'Winkels',
    evenementen: 'Evenementen',
    prijzen: 'Prijzen',
    demo: 'Vraag een demo',
  },
  click: {
    mail: 'E-mailadres (demo)',
    phone: 'Telefoonnummer (demo)',
    look: 'Kom eens kijken',
    login: 'Inloggen',
  },
  device: { phone: 'Telefoon', tablet: 'Tablet', computer: 'Computer' },
  browser: {
    other: 'Andere',
    Facebook: 'In de app van Facebook',
    Instagram: 'In de app van Instagram',
  },
  system: { other: 'Andere' },
} satisfies Record<string, Record<string, string>>;

export const nameOf = (kind: keyof typeof NAMES, value: string): string =>
  (NAMES[kind] as Record<string, string>)[value] ?? value;

const languages = new Intl.DisplayNames('nl-BE', { type: 'language' });
export const languageName = (code: string): string =>
  code ? (languages.of(code) ?? code) : 'Onbekend';

const countries = new Intl.DisplayNames('nl-BE', { type: 'region' });
export const countryName = (code: string): string =>
  code ? (countries.of(code) ?? code) : 'Onbekend';

/** What a visitor did, in a few words. */
export function stepName({ kind, value }: WebsiteStep): string {
  switch (kind) {
    case 'page':
      return nameOf('page', value);
    case 'section':
      return `zag “${nameOf('section', value)}”`;
    case 'click':
    case 'demo':
      return `klikte op “${nameOf('click', value)}”`;
  }
}

/** Of a step in DURATION_STEPS. */
export function durationName(value: string): string {
  const from = Number(value);
  const to = DURATION_STEPS.find((step) => step > from);
  if (to === undefined) return `Langer dan ${durationText(from)}`;
  return from === 0
    ? `Minder dan ${durationText(to)}`
    : `${durationText(from)} tot ${durationText(to)}`;
}

export function durationText(seconds: number): string {
  const whole = Math.round(seconds);
  const [minutes, rest] = [Math.floor(whole / 60), whole % 60];
  return [minutes > 0 && `${minutes} min`, (rest > 0 || minutes === 0) && `${rest} s`]
    .filter(Boolean)
    .join(' ');
}

const CHANNELS: [string, RegExp][] = [
  ['Zoekmachines', /(^|\.)(google|bing|duckduckgo|ecosia|yahoo|qwant|startpage|yandex|brave)\./],
  [
    'Sociale media',
    /(^|\.)(facebook|instagram|linkedin|tiktok|pinterest|youtube|reddit|threads|twitter|x|t|lnkd)\.(com|net|in|co|be)$|^com\.(facebook|instagram|linkedin)/,
  ],
  [
    'AI-assistenten',
    /(^|\.)(chatgpt\.com|claude\.ai|perplexity\.ai|gemini\.google\.com|copilot\.microsoft\.com)$/,
  ],
];

export function channelOf(source: string): string {
  if (source === '') return 'Rechtstreeks';
  // Before the search engines, because one of them is of Google.
  const found = CHANNELS.toReversed().find(([, pattern]) => pattern.test(source));
  return found?.[0] ?? 'Andere websites';
}

export function byChannel(sources: WebsiteOrigins): WebsiteOrigins {
  const channels = new Map<string, WebsiteOrigins[number]>();
  for (const { value, count, demos } of sources) {
    const name = channelOf(value);
    const known = channels.get(name) ?? { value: name, count: 0, demos: 0 };
    channels.set(name, { ...known, count: known.count + count, demos: known.demos + demos });
  }
  return [...channels.values()].sort((a, b) => b.count - a.count);
}

/** Visits on each day of the week, from Monday. */
export function byWeekday(days: { date: string; visits: number }[]): number[] {
  const counts = Array.from({ length: 7 }, () => 0);
  for (const { date, visits } of days) {
    const index = (new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7;
    counts[index] = (counts[index] ?? 0) + visits;
  }
  return counts;
}

/** As a whole percentage. Nothing of nothing is not a percentage. */
export const share = (part: number, whole: number): string =>
  whole === 0 ? '' : `${Math.round((part / whole) * 100)}%`;

export const count = (value: number): string => value.toLocaleString('nl-BE');
