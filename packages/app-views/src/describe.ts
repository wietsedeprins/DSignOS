import type { AppData, AppLanguage, AppOf, ScreenApp } from '@dsignos/contracts';
import { addDays, toInstant, toLocal } from '@dsignos/scheduling';
import { clockFace, qrCode, weatherIcon } from './drawings.js';
import { menu } from './menu.js';
import { box, type Node } from './node.js';
import { LOCALES, WORDS } from './words.js';

export interface AppMoment {
  now: number;
  /** Of the screen. */
  timezone: string;
  /** What the server fetched for this app. */
  data: AppData | null;
}

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const formats = new Map<string, Intl.DateTimeFormat>();
function format(
  time: number,
  language: AppLanguage,
  timezone: string,
  options: Intl.DateTimeFormatOptions,
): string {
  const key = JSON.stringify([language, timezone, options]);
  let found = formats.get(key);
  if (!found) {
    found = new Intl.DateTimeFormat(LOCALES[language], { ...options, timeZone: timezone });
    formats.set(key, found);
  }
  return found.format(time);
}

/** What clocks and calendars in this timezone show, as `2026-12-31T09:05`. */
const localOf = (time: number, timezone: string) => toLocal(new Date(time), timezone);
const dateOf = (time: number, timezone: string) => localOf(time, timezone).slice(0, 10);
const clockOf = (time: number, timezone: string) => localOf(time, timezone).slice(11, 16);
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** Lets a long address break anywhere. Other words stay whole, and make the letters smaller. */
const breakable = (text: string) =>
  text.replace(/\S{25,}/g, (word) => word.replace(/.{8}(?=.)/gu, '$&\u200b'));
const title = (text: string) => (text ? box('title', breakable(text)) : null);

/**
 * What this app shows at this moment. Null when it has nothing to show, such as the weather before
 * it was fetched: a playlist then skips it.
 */
export function describeApp(app: ScreenApp, moment: AppMoment): Node | null {
  switch (app.type) {
    case 'clock':
      return clock(app.settings, moment);
    case 'countdown':
      return countdown(app.settings, moment);
    case 'text':
      return box(
        `text ${app.settings.align}`,
        title(app.settings.title),
        app.settings.body && box('body', breakable(app.settings.body)),
      );
    case 'ticker':
      return box('ticker', tickerText(app));
    case 'qr':
      return box('qr', title(app.settings.title), qrCode(app.settings.content));
    case 'wifi':
      return wifi(app.settings);
    case 'weather':
      return weather(app.settings, moment);
    case 'agenda':
      return agenda(app.settings, moment);
    case 'menu':
      return menu(app.settings, moment);
  }
}

export const tickerText = ({ settings }: AppOf<'ticker'>) => settings.lines.join('   •   ');

function clock(settings: AppOf<'clock'>['settings'], { now, timezone: ofScreen }: AppMoment): Node {
  const { language, face, show, seconds } = settings;
  const timezone = settings.timezone ?? ofScreen;
  const second = Math.floor(now / SECOND) % 60;
  const [hour = 0, minute = 0] = clockOf(now, timezone).split(':').map(Number);
  const time =
    face === 'analog'
      ? clockFace(hour, minute, seconds ? second : null)
      : box(
          'time',
          clockOf(now, timezone) + (seconds ? `:${String(second).padStart(2, '0')}` : ''),
        );
  const date = format(now, language, timezone, {
    ...{ weekday: 'long', day: 'numeric', month: 'long' },
  });
  return box(
    `clock ${show}`,
    title(settings.title),
    show === 'date' ? null : time,
    show === 'time' ? null : box('date', capital(date)),
  );
}

function countdown(settings: AppOf<'countdown'>['settings'], { now }: AppMoment): Node | null {
  const { language, direction, seconds, message } = settings;
  const at = toInstant(settings.at, settings.timezone).getTime();
  if (direction === 'down' && now >= at) {
    return message ? box('countdown', box('message', breakable(message))) : null;
  }
  // Rounded up while counting down, so that it ends at zero and not one before it.
  const step = seconds ? SECOND : MINUTE;
  const passed = Math.max(0, now - at);
  const left =
    direction === 'down' ? Math.ceil((at - now) / step) * step : Math.floor(passed / step) * step;
  const parts = [
    ['days', Math.floor(left / DAY)],
    ['hours', Math.floor(left / HOUR) % 24],
    ['minutes', Math.floor(left / MINUTE) % 60],
    ...(seconds ? ([['seconds', Math.floor(left / SECOND) % 60]] as const) : []),
  ] as const;
  // Leaves out the zeros in front, but always keeps the smallest unit.
  const first = Math.min(parts.findIndex(([, value]) => value > 0) >>> 0, parts.length - 1);
  const { units } = WORDS[language];
  return box(
    'countdown',
    title(settings.title),
    box(
      'parts',
      ...parts
        .slice(first)
        // Two digits after the first number, so that nothing moves while it counts.
        .map(([unit, value], index) =>
          box(
            'part',
            box('number', String(value).padStart(index > 0 ? 2 : 1, '0')),
            box('unit', units[unit][value === 1 ? 0 : 1]),
          ),
        ),
    ),
  );
}

/** The text that phones understand as a network to join. */
export function wifiCode({
  ssid,
  password,
  security,
  hidden,
}: Pick<AppOf<'wifi'>['settings'], 'ssid' | 'password' | 'security' | 'hidden'>): string {
  const escape = (value: string) => value.replace(/[\\;,":]/g, '\\$&');
  return [
    `WIFI:T:${security === 'wpa' ? 'WPA' : 'nopass'}`,
    `S:${escape(ssid)}`,
    ...(security === 'wpa' ? [`P:${escape(password)}`] : []),
    ...(hidden ? ['H:true'] : []),
    ';',
  ].join(';');
}

function wifi(settings: AppOf<'wifi'>['settings']): Node {
  const { language, ssid, security, password, showPassword } = settings;
  const words = WORDS[language];
  return box(
    'wifi',
    title(settings.title),
    box(
      'join',
      qrCode(wifiCode(settings)),
      box(
        'details',
        box('label', words.network),
        box('value', ssid),
        ...(security === 'wpa' && showPassword
          ? [box('label', words.password), box('value', password)]
          : []),
      ),
    ),
  );
}

const degrees = (value: number) => `${Math.round(value) || 0}°`;

function weather(
  { language, show }: AppOf<'weather'>['settings'],
  { now, timezone, data }: AppMoment,
): Node | null {
  if (data?.type !== 'weather') return null;
  const today = dateOf(now, timezone);
  // The hour that goes on now counts too. What is over is skipped, also when nothing new came.
  const hours = data.hours.filter(({ at }) => Date.parse(at) > now - HOUR);
  const days = data.days.filter(({ date }) => date >= today);
  const [current] = hours;
  const frame = (...children: (Node | null)[]) =>
    box(`weather ${show}`, title(data.place), ...children, box('source', data.attribution));

  if (show === 'days') {
    if (days[0]?.date !== today) return null;
    return frame(
      box(
        'columns',
        ...days
          .slice(0, 5)
          .map(({ date, icon, min, max }) =>
            box(
              'column',
              box('when', capital(format(Date.parse(date), language, 'UTC', { weekday: 'short' }))),
              weatherIcon(icon),
              box('strong', degrees(max)),
              box('soft', degrees(min)),
            ),
          ),
      ),
    );
  }
  if (!current || Date.parse(current.at) > now + HOUR) return null;
  if (show === 'hours') {
    return frame(
      box(
        'columns',
        ...hours
          .filter((_, index) => index % 2 === 0)
          .slice(0, 6)
          .map(({ at, icon, temperature }) =>
            box(
              'column',
              box('when', clockOf(Date.parse(at), timezone)),
              weatherIcon(icon),
              box('strong', degrees(temperature)),
            ),
          ),
      ),
    );
  }
  const [day] = days;
  return frame(
    box('current', weatherIcon(current.icon), box('temperature', degrees(current.temperature))),
    box('summary', WORDS[language].weather[current.icon]),
    day?.date === today ? box('soft', `${degrees(day.min)} / ${degrees(day.max)}`) : null,
  );
}

function agenda(
  settings: AppOf<'agenda'>['settings'],
  { now, timezone, data }: AppMoment,
): Node | null {
  if (data?.type !== 'agenda') return null;
  const { language, days, maxEvents, showLocation } = settings;
  const words = WORDS[language];
  const today = dateOf(now, timezone);
  const tomorrow = addDays(today, 1);
  const end = toInstant(`${addDays(today, days)}T00:00`, timezone).getTime();
  // Without a connection for too long. An empty list would say that nothing is planned.
  if (Date.parse(data.until) <= now) return null;

  const events = data.events
    .filter((event) => Date.parse(event.end) > now && Date.parse(event.start) < end)
    .slice(0, maxEvents)
    .map((event) => {
      const start = Date.parse(event.start);
      const date = start < now ? today : dateOf(start, timezone);
      return { ...event, date, time: event.allDay ? words.allDay : clockOf(start, timezone) };
    });
  const dayName = (date: string) => {
    if (date === today) return words.today;
    if (date === tomorrow) return words.tomorrow;
    return capital(
      format(Date.parse(date), language, 'UTC', { weekday: 'long', day: 'numeric', month: 'long' }),
    );
  };
  const rows = events.flatMap(({ date, time, title, location }, index) => [
    ...(date === events[index - 1]?.date ? [] : [box('day', dayName(date))]),
    box(
      'event',
      box('when', time),
      box(
        'what',
        breakable(title),
        showLocation && location ? box('where', breakable(location)) : null,
      ),
    ),
  ]);
  return box(
    'agenda',
    title(settings.title),
    ...(rows.length > 0 ? rows : [box('none', words.noEvents)]),
  );
}
