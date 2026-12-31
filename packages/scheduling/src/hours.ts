import { addDays, DAY, toInstant, toLocal, weekdayOf } from './local-time.js';

/** From one clock time to another. Not later than the start means: on the next day. */
export interface Period {
  startTime: string;
  endTime: string;
}

/** When a place is open, by its own clock. */
export interface Hours {
  week: readonly (Period & {
    /** 1 is Monday and 7 is Sunday. */
    weekdays: readonly number[];
  })[];
  /** What happens on a public holiday in Belgium: the hours of that weekday, or nothing. */
  holidays: 'usual' | 'closed';
  /** Days that differ, such as a vacation. Without periods it is closed. */
  exceptions: readonly { firstDate: string; lastDate: string; periods: readonly Period[] }[];
}

/** Long enough to see the end of any vacation. */
const LOOK_AHEAD = 400 * DAY;

/** The Sunday of Easter, by the rule of Gauss as Meeus wrote it down. */
function easter(year: number): string {
  const a = year % 19;
  const [b, c] = [Math.floor(year / 100), year % 100];
  const [d, e] = [Math.floor(b / 4), b % 4];
  const g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - d - g + 15) % 30;
  const [i, k] = [Math.floor(c / 4), c % 4];
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const day = h + l - 7 * m + 114;
  const two = (value: number) => String(value).padStart(2, '0');
  return `${year}-${two(Math.floor(day / 31))}-${two((day % 31) + 1)}`;
}

/** The ten legal holidays of Belgium, by their name in Dutch. */
export function belgianHolidays(year: number): { date: string; name: string }[] {
  const sunday = easter(year);
  return [
    { date: `${year}-01-01`, name: 'Nieuwjaar' },
    { date: addDays(sunday, 1), name: 'Paasmaandag' },
    { date: `${year}-05-01`, name: 'Dag van de Arbeid' },
    { date: addDays(sunday, 39), name: 'Hemelvaart' },
    { date: addDays(sunday, 50), name: 'Pinkstermaandag' },
    { date: `${year}-07-21`, name: 'Nationale feestdag' },
    { date: `${year}-08-15`, name: 'Onze-Lieve-Vrouw-Hemelvaart' },
    { date: `${year}-11-01`, name: 'Allerheiligen' },
    { date: `${year}-11-11`, name: 'Wapenstilstand' },
    { date: `${year}-12-25`, name: 'Kerstmis' },
  ].sort((a, b) => (a.date < b.date ? -1 : 1));
}

const holidays = new Map<number, ReadonlySet<string>>();

function isHoliday(date: string): boolean {
  const year = Number(date.slice(0, 4));
  let found = holidays.get(year);
  if (!found) holidays.set(year, (found = new Set(belgianHolidays(year).map((it) => it.date))));
  return found.has(date);
}

/**
 * The periods that start on this date. An exception goes before a holiday. Of two exceptions, the
 * shortest counts: one evening in the middle of a vacation.
 */
export function periodsOn({ week, holidays, exceptions }: Hours, date: string): readonly Period[] {
  const length = (it: Hours['exceptions'][number]) =>
    Date.parse(it.lastDate) - Date.parse(it.firstDate);
  const [exception] = exceptions
    .filter(({ firstDate, lastDate }) => date >= firstDate && date <= lastDate)
    .sort((a, b) => length(a) - length(b));
  if (exception) return exception.periods;
  if (holidays === 'closed' && isHoliday(date)) return [];
  return week.filter(({ weekdays }) => weekdays.includes(weekdayOf(date)));
}

/** When it is open between `from` and `to`, in order and without overlap. */
export function openSpans(
  hours: Hours,
  timezone: string,
  from: Date,
  to: Date,
): { start: Date; end: Date }[] {
  const spans: { start: Date; end: Date }[] = [];
  const last = toLocal(to, timezone).slice(0, 10);
  // Yesterday evening can go on until now.
  let date = addDays(toLocal(from, timezone).slice(0, 10), -1);
  for (; date <= last; date = addDays(date, 1)) {
    for (const { startTime, endTime } of periodsOn(hours, date)) {
      const endDate = endTime <= startTime ? addDays(date, 1) : date;
      const start = toInstant(`${date}T${startTime}`, timezone);
      const end = toInstant(`${endDate}T${endTime}`, timezone);
      if (start < end && start < to && end > from) spans.push({ start, end });
    }
  }
  spans.sort((a, b) => a.start.getTime() - b.start.getTime());
  const merged: typeof spans = [];
  for (const span of spans) {
    const previous = merged.at(-1);
    if (previous && span.start <= previous.end) {
      if (span.end > previous.end) previous.end = span.end;
    } else merged.push(span);
  }
  return merged;
}

export function isOpenAt(hours: Hours, timezone: string, time: Date): boolean {
  return openSpans(hours, timezone, time, new Date(time.getTime() + 1)).length > 0;
}

/** When it opens or closes next, or null when that does not happen within a year. */
export function nextChange(hours: Hours, timezone: string, time: Date): Date | null {
  // Most of the time the answer is close.
  for (const ahead of [8 * DAY, LOOK_AHEAD]) {
    const to = new Date(time.getTime() + ahead);
    const [next] = openSpans(hours, timezone, time, to);
    if (!next) continue;
    if (next.start > time) return next.start;
    if (next.end < to) return next.end;
  }
  return null;
}
