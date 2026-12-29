import { addDays, DAY, daysInMonth, toInstant, toLocal, weekdayOf } from './local-time.js';

/** `until` is the last date on which it may start, or null to go on forever. */
export type Recurrence = Weekly | Monthly | Yearly;

export interface Weekly {
  /** 1 is Monday and 7 is Sunday. */
  weekdays: readonly number[];
  until: string | null;
}

/** Every month on the date of the start, on its weekday (such as the second Tuesday) or the last. */
export interface Monthly {
  monthly: 'date' | 'weekday' | 'last_weekday';
  until: string | null;
}

/** Every year on the date of the start. */
export interface Yearly {
  yearly: true;
  until: string | null;
}

/** When something is planned. A recurring rule keeps the same clock times in summer and winter. */
export interface Rule {
  timezone: string;
  /** Without recurrence the period itself, otherwise the times of a day and the first date. */
  startsAt: Date;
  /** Null only without recurrence: it then goes on until somebody stops it. */
  endsAt: Date | null;
  recurrence: Recurrence | null;
}

/** From `start` up to but not including `end`. */
export interface Span {
  start: Date;
  end: Date | null;
}

/** Every week the same clock times, from the first up to and including the last date. */
export interface DailyHours {
  timezone: string;
  firstDate: string;
  lastDate: string;
  weekdays: readonly number[];
  startTime: string;
  /** Not later than `startTime` means: on the next day. */
  endTime: string;
}

export function dailyRule(hours: DailyHours) {
  const { timezone, firstDate, lastDate, weekdays, startTime, endTime } = hours;
  const endDate = endTime <= startTime ? addDays(firstDate, 1) : firstDate;
  return {
    timezone,
    startsAt: toInstant(`${firstDate}T${startTime}`, timezone),
    endsAt: toInstant(`${endDate}T${endTime}`, timezone),
    recurrence: { weekdays: [...weekdays], until: lastDate },
  } satisfies Rule;
}

/** Which dates fit, for something that began on `first`. A month that is too short uses its last day. */
function pattern(recurrence: Recurrence, first: string): (date: string) => boolean {
  if ('weekdays' in recurrence) return (date) => recurrence.weekdays.includes(weekdayOf(date));
  const dayOf = (date: string) => Number(date.slice(8));
  const sameDay = (date: string) => dayOf(date) === Math.min(dayOf(first), daysInMonth(date));
  if ('yearly' in recurrence) {
    return (date) => date.slice(5, 7) === first.slice(5, 7) && sameDay(date);
  }
  if (recurrence.monthly === 'date') return sameDay;
  const weekday = weekdayOf(first);
  const week = (date: string) => Math.ceil(dayOf(date) / 7);
  return recurrence.monthly === 'weekday'
    ? (date) => weekdayOf(date) === weekday && week(date) === week(first)
    : (date) => weekdayOf(date) === weekday && dayOf(date) + 7 > daysInMonth(date);
}

/** Every period of the rule that falls at least partly between `from` and `to`, in order. */
export function occurrences(rule: Rule, from: Date, to: Date): Span[] {
  const { timezone, startsAt, endsAt, recurrence } = rule;
  const inRange = ({ start, end }: Span) => start < to && (end === null || end > from);
  if (recurrence === null || endsAt === null) {
    return [{ start: startsAt, end: endsAt }].filter(inRange);
  }

  const [firstDate = '', startTime = ''] = toLocal(startsAt, timezone).split('T');
  const [endDate = '', endTime = ''] = toLocal(endsAt, timezone).split('T');
  const nights = Math.round((Date.parse(endDate) - Date.parse(firstDate)) / DAY);
  const localDate = (time: Date) => toLocal(time, timezone).slice(0, 10);

  const earliest = addDays(localDate(from), -nights);
  const lastDate = localDate(to);
  const { until } = recurrence;
  const fits = pattern(recurrence, firstDate);
  const spans: Span[] = [];
  for (
    let date = earliest > firstDate ? earliest : firstDate;
    date <= lastDate && (until === null || date <= until);
    date = addDays(date, 1)
  ) {
    if (!fits(date)) continue;
    const span = {
      start: toInstant(`${date}T${startTime}`, timezone),
      end: toInstant(`${addDays(date, nights)}T${endTime}`, timezone),
    };
    // Empty when all of it falls in the hour that is skipped.
    if (span.start < span.end && inRange(span)) spans.push(span);
  }
  return spans;
}

/** Long enough to see every weekday of two rules side by side. */
const WEEKS = 15 * DAY;
/** Long enough to see something that happens every month or year. */
const YEAR = 400 * DAY;

const isRare = ({ recurrence }: Rule) => recurrence !== null && !('weekdays' in recurrence);
const horizon = (...rules: Rule[]) => (rules.some(isRare) ? YEAR : WEEKS);

/**
 * The first moment from `now` on at which both rules are active, or null. It looks about a year
 * ahead for something that happens every month or year, and otherwise sees every combination.
 */
export function firstOverlap(a: Rule, b: Rule, now: Date): Date | null {
  const from = new Date(Math.max(now.getTime(), a.startsAt.getTime(), b.startsAt.getTime()));
  const to = new Date(from.getTime() + horizon(a, b));
  // The rarest one first, so that the other needs a look only at a few moments.
  const [rare, often] = isRare(b) && !isRare(a) ? [b, a] : [a, b];
  for (const span of occurrences(rare, from, to)) {
    const start = span.start > from ? span.start : from;
    const end = span.end && span.end < to ? span.end : to;
    const [other] = occurrences(often, start, end);
    if (other) return other.start > start ? other.start : start;
  }
  return null;
}

/** Whether nothing of the rule is left from `now` on. Also true when no date ever fits. */
export function isFinished(rule: Rule, now: Date): boolean {
  const from = new Date(Math.max(now.getTime(), rule.startsAt.getTime()));
  return occurrences(rule, now, new Date(from.getTime() + horizon(rule))).length === 0;
}

/** Days and hours as people read them from a clock, so without a time zone. */
export interface ClockHours {
  weekdays: readonly number[];
  startTime: string;
  /** Not later than `startTime` means: on the next day. */
  endTime: string;
  firstDate: string | null;
  lastDate: string | null;
}

/**
 * Whether these hours go on when clocks show `local`, such as `2026-12-31T17:05`. It is about what
 * people see on the clock, so the end of summer time needs no attention.
 */
export function isRunning(hours: ClockHours, local: string): boolean {
  const { weekdays, startTime, endTime, firstDate, lastDate } = hours;
  const [today, time] = [local.slice(0, 10), local.slice(11, 16)];
  const startsOn = (date: string) =>
    weekdays.includes(weekdayOf(date)) &&
    (firstDate === null || date >= firstDate) &&
    (lastDate === null || date <= lastDate);
  if (startTime < endTime) return startsOn(today) && time >= startTime && time < endTime;
  return (startsOn(today) && time >= startTime) || (startsOn(addDays(today, -1)) && time < endTime);
}
