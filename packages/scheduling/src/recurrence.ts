import { addDays, DAY, toInstant, toLocal, weekdayOf } from './local-time.js';

export interface Recurrence {
  /** 1 is Monday and 7 is Sunday. */
  weekdays: readonly number[];
  /** The last date on which it may start, or null to go on forever. */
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
  const { weekdays, until } = recurrence;
  const spans: Span[] = [];
  for (
    let date = earliest > firstDate ? earliest : firstDate;
    date <= lastDate && (until === null || date <= until);
    date = addDays(date, 1)
  ) {
    if (!weekdays.includes(weekdayOf(date))) continue;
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
const PATTERN = 15 * DAY;

/** The first moment from `now` on at which both rules are active, or null. */
export function firstOverlap(a: Rule, b: Rule, now: Date): Date | null {
  const from = new Date(Math.max(now.getTime(), a.startsAt.getTime(), b.startsAt.getTime()));
  const to = new Date(from.getTime() + PATTERN);
  const others = occurrences(b, from, to);
  for (const span of occurrences(a, from, to)) {
    for (const other of others) {
      const start = new Date(Math.max(from.getTime(), span.start.getTime(), other.start.getTime()));
      if ((!span.end || start < span.end) && (!other.end || start < other.end)) return start;
    }
  }
  return null;
}

/** Whether nothing of the rule is left from `now` on. Also true when no date ever fits. */
export function isFinished(rule: Rule, now: Date): boolean {
  const from = new Date(Math.max(now.getTime(), rule.startsAt.getTime()));
  return occurrences(rule, now, new Date(from.getTime() + PATTERN)).length === 0;
}
