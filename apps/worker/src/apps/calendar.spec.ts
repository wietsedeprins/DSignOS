import { describe, expect, it } from 'vitest';
import { readCalendar } from './calendar.js';
import { FeedError } from './feed-error.js';

const WINDOW = {
  from: new Date('2026-03-23T00:00:00Z'),
  to: new Date('2026-04-06T00:00:00Z'),
  timezone: 'Europe/Brussels',
};
const event = (...lines: string[]) => ['BEGIN:VEVENT', 'UID:1', ...lines, 'END:VEVENT'];
const calendar = (...lines: string[]) =>
  ['BEGIN:VCALENDAR', 'VERSION:2.0', ...lines, 'END:VCALENDAR'].join('\r\n');
const read = (...lines: string[]) => readCalendar(calendar(...lines), WINDOW).events;
const starts = (...lines: string[]) => read(...lines).map(({ start }) => start);

function problemWith(text: string): string {
  try {
    readCalendar(text, WINDOW);
  } catch (error) {
    if (error instanceof FeedError) return error.problem;
  }
  return 'none';
}

describe('readCalendar', () => {
  it('keeps what a screen shows, and leaves out what is personal', () => {
    const found = read(
      ...event(
        'SUMMARY:Quiz\\, met\\n prijzen',
        'DTSTART:20260324T190000Z',
        'DTEND:20260324T210000Z',
        'LOCATION:Zaal 1',
        'DESCRIPTION:Bel Jan op 0470 00 00 00',
        'ATTENDEE;CN=Jan:mailto:jan@example.test',
      ),
      ...event('SUMMARY:Dokter', 'CLASS:PRIVATE', 'DTSTART:20260324T190000Z'),
      ...event('SUMMARY:Afgelast', 'STATUS:CANCELLED', 'DTSTART:20260324T190000Z'),
      ...event('DTSTART:20260324T190000Z'),
      ...event('SUMMARY:Vorig jaar', 'DTSTART:20250324T190000Z'),
    );
    expect(found).toEqual([
      {
        ...{ title: 'Quiz, met prijzen', location: 'Zaal 1', allDay: false },
        ...{ start: '2026-03-24T19:00:00.000Z', end: '2026-03-24T21:00:00.000Z' },
      },
    ]);
  });

  it('repeats at the same time on the clock, also when summer time begins', () => {
    const lines = event(
      'SUMMARY:Yoga',
      'DTSTART;TZID=Europe/Brussels:20200106T100000',
      'DURATION:PT1H',
      'RRULE:FREQ=WEEKLY;BYDAY=MO,WE',
      'EXDATE;TZID=Europe/Brussels:20260325T100000',
    );
    expect(starts(...lines)).toEqual([
      ...['2026-03-23T09:00:00.000Z', '2026-03-30T08:00:00.000Z', '2026-04-01T08:00:00.000Z'],
    ]);
  });

  it('replaces one repetition that was moved or called off', () => {
    const rule = ['SUMMARY:Markt', 'DTSTART:20260301T080000Z', 'RRULE:FREQ=WEEKLY'];
    const moved = [
      ...['RECURRENCE-ID:20260329T080000Z', 'SUMMARY:Paasmarkt', 'DTSTART:20260330T080000Z'],
    ];
    const cancelled = ['RECURRENCE-ID:20260405T080000Z', 'SUMMARY:Markt', 'STATUS:CANCELLED'];
    const found = read(
      ...event(...rule),
      ...event(...moved),
      ...event(...cancelled, 'DTSTART:20260405T080000Z'),
    );
    expect(found.map(({ title, start }) => [title, start])).toEqual([
      ['Paasmarkt', '2026-03-30T08:00:00.000Z'],
    ]);
  });

  it('takes whole days in the timezone of the customer', () => {
    const [found] = read(
      ...event('SUMMARY:Weekend', 'DTSTART;VALUE=DATE:20260328', 'DTEND;VALUE=DATE:20260330'),
    );
    // The clocks change on that Sunday.
    expect(found).toMatchObject({
      ...{ allDay: true, start: '2026-03-27T23:00:00.000Z', end: '2026-03-29T22:00:00.000Z' },
    });
  });

  it('understands the timezones of Outlook, and times without one', () => {
    const outlook = [
      ...['BEGIN:VTIMEZONE', 'TZID:Romance Standard Time'],
      ...['BEGIN:STANDARD', 'DTSTART:16010101T030000', 'TZOFFSETFROM:+0200'],
      ...['TZOFFSETTO:+0100', 'RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10', 'END:STANDARD'],
      ...['BEGIN:DAYLIGHT', 'DTSTART:16010101T020000', 'TZOFFSETFROM:+0100'],
      ...['TZOFFSETTO:+0200', 'RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3', 'END:DAYLIGHT'],
      'END:VTIMEZONE',
    ];
    const at = (zone: string, day: string) =>
      event('SUMMARY:X', `DTSTART${zone}:${day}T120000`, 'DURATION:PT1H');
    const zone = ';TZID=Romance Standard Time';
    expect(starts(...outlook, ...at(zone, '20260327'), ...at(zone, '20260331'))).toEqual([
      ...['2026-03-27T11:00:00.000Z', '2026-03-31T10:00:00.000Z'],
    ]);
    expect(starts(...at('', '20260327'))).toEqual(['2026-03-27T11:00:00.000Z']);
  });

  it('says up to when it is complete', () => {
    const many = Array.from({ length: 200 }, (_, i) =>
      event(`SUMMARY:${i}`, `DTSTART:202603${24 + (i % 5)}T100000Z`),
    );
    const { events, until } = readCalendar(calendar(...many.flat()), WINDOW);
    expect(events).toHaveLength(150);
    expect(until).toBe('2026-03-27T10:00:00.000Z');
    expect(readCalendar(calendar(), WINDOW).until).toBe(WINDOW.to.toISOString());
  });

  it('survives anything that is not a good calendar', () => {
    expect(problemWith('<!doctype html><title>Log in</title>')).toBe('not_a_calendar');
    expect(problemWith('BEGIN:VCALENDAR\r\nnonsense')).toBe('not_a_calendar');
    // One broken event does not take the others with it.
    const good = event('SUMMARY:Goed', 'DTSTART:20260324T190000Z');
    expect(read(...event('SUMMARY:Stuk', 'DTSTART:20269999T999999'), ...good)).toHaveLength(1);
  });

  it('gives up on a rule that never gets ready', () => {
    const rule = 'RRULE:FREQ=DAILY;BYMONTH=2;BYMONTHDAY=31';
    const lines = event('SUMMARY:Nooit', 'DTSTART:20200101T100000Z', rule);
    expect(problemWith(calendar(...lines))).toBe('too_large');
  });
});
