import { Script } from 'node:vm';
import type { AgendaData } from '@dsignos/contracts';
import { addDays, DAY, toInstant } from '@dsignos/scheduling';
import ICAL from 'ical.js';
import { FeedError } from './feed-error.js';

const MAX_EVENTS = 150;
const MAX_TITLE = 200;
/** A calendar that repeats something every second, or on 31 February, never gets ready. */
const TIME_LIMIT = 3_000;

type Event = AgendaData['events'][number];
interface Window {
  from: Date;
  to: Date;
  /** For days without a time, and times without a timezone. */
  timezone: string;
}

/**
 * The events of a calendar in this period, with every repetition written out. Only what a screen
 * shows is kept: no description, no guests, and nothing that is marked as private.
 */
export function readCalendar(text: string, window: Window): AgendaData {
  if (!text.slice(0, 1_000).includes('BEGIN:VCALENDAR')) throw new FeedError('not_a_calendar');
  let events: Event[];
  try {
    const run = () => eventsOf(text, window);
    // Only a script can be stopped halfway from the outside.
    events = new Script('run()').runInNewContext({ run }, { timeout: TIME_LIMIT }) as Event[];
  } catch (error) {
    const isTooMuch = (error as { code?: string }).code === 'ERR_SCRIPT_EXECUTION_TIMEOUT';
    throw new FeedError(isTooMuch ? 'too_large' : 'not_a_calendar');
  }
  events.sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
  const until = events[MAX_EVENTS]?.start ?? window.to.toISOString();
  return { type: 'agenda', until, events: events.slice(0, MAX_EVENTS) };
}

function eventsOf(text: string, window: Window): Event[] {
  const parsed = ICAL.parse(text) as unknown[];
  // Usually one calendar, but a file can hold several after each other.
  const calendars = typeof parsed[0] === 'string' ? [parsed] : (parsed as unknown[][]);
  return calendars.flatMap((data) => {
    const components = new ICAL.Component(data).getAllSubcomponents('vevent');
    // A changed repetition is an event of its own, which says which one it replaces.
    const replaced = new Map<string, Set<number>>();
    for (const component of components) {
      const property = component.getFirstProperty('recurrence-id');
      if (!property) continue;
      const uid = String(component.getFirstPropertyValue('uid'));
      const moments = replaced.get(uid) ?? new Set();
      moments.add(momentOf(property.getFirstValue() as ICAL.Time, property, window.timezone));
      replaced.set(uid, moments);
    }
    return components.flatMap((component) => {
      try {
        return occurrencesOf(component, replaced, window);
      } catch {
        // One broken event is no reason to show nothing at all.
        return [];
      }
    });
  });
}

function occurrencesOf(
  component: ICAL.Component,
  replaced: Map<string, Set<number>>,
  { from, to, timezone }: Window,
): Event[] {
  const value = (name: string) => String(component.getFirstPropertyValue(name) ?? '');
  const clean = (name: string) => value(name).replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE);
  const title = clean('summary');
  const isHidden =
    ['PRIVATE', 'CONFIDENTIAL'].includes(value('class').toUpperCase()) ||
    value('status').toUpperCase() === 'CANCELLED';
  const property = component.getFirstProperty('dtstart');
  if (!title || isHidden || !property) return [];

  const event = new ICAL.Event(component, { exceptions: [] });
  const allDay = event.startDate.isDate;
  const startOf = (time: ICAL.Time) => momentOf(time, property, timezone);
  const endProperty = component.getFirstProperty('dtend') ?? property;
  const duration = momentOf(event.endDate, endProperty, timezone) - startOf(event.startDate);
  const endOf = (time: ICAL.Time, start: number) =>
    // A day is not always 24 hours.
    allDay
      ? toInstant(`${addDays(dateOf(time), Math.round(duration / DAY))}T00:00`, timezone).getTime()
      : start + duration;
  const found: Event[] = [];
  const add = (time: ICAL.Time) => {
    const start = startOf(time);
    const end = endOf(time, start);
    if (end <= from.getTime() || start >= to.getTime()) return;
    found.push({
      ...{ title, allDay, location: clean('location') || null },
      ...{ start: new Date(start).toISOString(), end: new Date(end).toISOString() },
    });
  };

  if (!event.isRecurring() || component.hasProperty('recurrence-id')) {
    add(event.startDate);
    return found;
  }
  const changed = replaced.get(value('uid'));
  const iterator = event.iterator();
  // `next` gives nothing at the end, although its type does not say so.
  for (
    let time = iterator.next() as ICAL.Time | null;
    time;
    time = iterator.next() as ICAL.Time | null
  ) {
    // Without timezones, because years of old repetitions have to go by fast.
    const roughly = Date.parse(`${dateOf(time)}T00:00Z`);
    if (roughly + duration < from.getTime() - 3 * DAY) continue;
    if (roughly > to.getTime() + DAY || found.length > MAX_EVENTS) break;
    if (!changed?.has(startOf(time))) add(time);
  }
  return found;
}

const pad = (value: number, length = 2) => String(value).padStart(length, '0');
const dateOf = ({ year, month, day }: ICAL.Time) => `${pad(year, 4)}-${pad(month)}-${pad(day)}`;

function momentOf(time: ICAL.Time, property: ICAL.Property, timezone: string): number {
  if (time.isDate) return toInstant(`${dateOf(time)}T00:00`, timezone).getTime();
  const local = `${dateOf(time)}T${pad(time.hour)}:${pad(time.minute)}`;
  if (time.zone === ICAL.Timezone.utcTimezone) return Date.parse(`${local}Z`);
  const zone = property.getFirstParameter('tzid');
  if (zone && isTimezone(zone)) return toInstant(local, zone).getTime();
  // Outlook uses names of its own, and describes them in the file.
  if (zone && time.zone?.component) return time.toUnixTime() * 1_000;
  return toInstant(local, timezone).getTime();
}

const known = new Map<string, boolean>();
function isTimezone(name: string): boolean {
  let found = known.get(name);
  if (found === undefined) {
    try {
      new Intl.DateTimeFormat('en', { timeZone: name });
      found = true;
    } catch {
      found = false;
    }
    if (known.size < 1_000) known.set(name, found);
  }
  return found;
}
