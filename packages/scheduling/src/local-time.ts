export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;

const formats = new Map<string, Intl.DateTimeFormat>();

function formatFor(timezone: string): Intl.DateTimeFormat {
  let format = formats.get(timezone);
  if (!format) {
    // Swedish writes dates as 2026-12-31 09:05.
    format = new Intl.DateTimeFormat('sv-SE', {
      timeZone: timezone,
      dateStyle: 'short',
      timeStyle: 'short',
    });
    formats.set(timezone, format);
  }
  return format;
}

/** What a clock in this timezone shows, as `2026-12-31T09:05`. */
export function toLocal(instant: Date, timezone: string): string {
  return formatFor(timezone).format(instant).replace(' ', 'T');
}

/** How far the clocks are ahead of UTC at this moment, in milliseconds. */
function offsetAt(time: number, timezone: string): number {
  const minute = Math.floor(time / MINUTE) * MINUTE;
  return Date.parse(`${toLocal(new Date(minute), timezone)}Z`) - minute;
}

/**
 * The moment at which a clock in this timezone shows `local`.
 *
 * Two days a year need a rule. A time that occurs twice, when summer time ends, means the first
 * one. A time that is skipped, when summer time begins, means the moment of the change itself. So
 * something from 02:30 to 03:30 then lasts from 03:00 to 03:30, and never runs past its end.
 */
export function toInstant(local: string, timezone: string): Date {
  const asUtc = Date.parse(`${local}Z`);
  const before = offsetAt(asUtc - DAY, timezone);
  const after = offsetAt(asUtc + DAY, timezone);
  const matches = [asUtc - before, asUtc - after].filter(
    (time) => time + offsetAt(time, timezone) === asUtc,
  );
  if (matches.length > 0) return new Date(Math.min(...matches));

  // The clocks go from `before` to `after` somewhere between these two moments.
  let [low, high] = [asUtc - after - MINUTE, asUtc - before];
  while (high - low > MINUTE) {
    const middle = low + Math.floor((high - low) / 2 / MINUTE) * MINUTE;
    if (offsetAt(middle, timezone) === before) low = middle;
    else high = middle;
  }
  return new Date(high);
}

/** False for a time that the clocks skip when summer time begins. */
export function existsLocally(local: string, timezone: string): boolean {
  return toLocal(toInstant(local, timezone), timezone) === local;
}

/** Calculates with dates such as `2026-12-31`, without any timezone. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00Z`) + days * DAY).toISOString().slice(0, 10);
}

/** 1 is Monday and 7 is Sunday. */
export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00Z`).getUTCDay() || 7;
}

export function daysInMonth(date: string): number {
  const [year, month] = date.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
