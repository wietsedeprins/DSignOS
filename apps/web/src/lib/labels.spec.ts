import { createTenantSchema, type Recurrence, timezoneSchema } from '@dsignos/contracts';
import { describe, expect, it } from 'vitest';
import {
  bookingText,
  byName,
  campaignWarningText,
  commandError,
  countryName,
  countryOptions,
  duration,
  euros,
  fileSize,
  hoursText,
  gigabytes,
  groupCommandText,
  monthLabel,
  monthPlus,
  momentText,
  overviewText,
  playingText,
  periodText,
  playingTime,
  playsText,
  problemText,
  publicationText,
  scheduleText,
  storageText,
  timezoneOptions,
  toSlug,
  tvText,
  updateText,
  warningText,
  shortDateTime,
} from './labels';

describe('toSlug', () => {
  it.each([
    ['Café De Zwaan', 'cafe-de-zwaan'],
    ["  't Hoekje & Co.  ", 't-hoekje-co'],
    [`${'a'.repeat(62)} b`, 'a'.repeat(62)],
  ])('turns %j into a slug that the API accepts', (name, slug) => {
    expect(toSlug(name)).toBe(slug);
    expect(createTenantSchema.shape.slug.safeParse(slug).success).toBe(true);
  });
});

describe('options', () => {
  it('keeps a stored value that is not in the list', () => {
    expect(countryOptions()).not.toContain('US');
    expect(countryOptions('US')).toContain('US');
    expect(timezoneOptions('UTC')).toContain('UTC');
  });

  it('offers only timezones that the API accepts', () => {
    expect(timezoneOptions().filter((zone) => !timezoneSchema.safeParse(zone).success)).toEqual([]);
  });

  it('names countries in Dutch', () => {
    expect(countryName('BE')).toBe('België');
  });
});

it('measurements are readable', () => {
  expect([59, 720, 15_120, 273_600].map(duration)).toEqual([
    '0 min',
    '12 min',
    '4 u 12 min',
    '3 d 4 u',
  ]);
  expect(gigabytes(20_550_000_000)).toBe('20,6 GB');
});

it('byName sorts like a person would', () => {
  expect(byName(['Zaal 10', 'zaal 2', 'École', 'Foyer'], (name) => name)).toEqual([
    'École',
    'Foyer',
    'zaal 2',
    'Zaal 10',
  ]);
});

it.each([
  [900, '1 kB'],
  [840_000, '840 kB'],
  [3_440_000, '3,4 MB'],
  [25_000_000, '25 MB'],
  [1_073_741_824, '1,1 GB'],
])('writes %i bytes as %s', (bytes, text) => {
  expect(fileSize(bytes)).toBe(text);
});

it.each([
  [400, '0:00'],
  [12_000, '0:12'],
  [59_999, '1:00'],
  [3_723_000, '1:02:03'],
])('writes %i ms as %s', (ms, text) => {
  expect(playingTime(ms)).toBe(text);
});

describe('planning', () => {
  it('describes when something plays', () => {
    const [start, end] = ['2027-02-01T11:30', '2027-02-01T14:00'];
    expect(scheduleText({ start, end, recurrence: { weekdays: [1, 3], until: null } })).toBe(
      'elke ma, wo van 11:30 tot 14:00, vanaf 01/02/2027',
    );
    const recurrence = { weekdays: [1, 2, 3, 4, 5, 6, 7], until: '2027-03-01' };
    expect(scheduleText({ start, end, recurrence })).toBe(
      'elke dag van 11:30 tot 14:00, vanaf 01/02/2027 tot en met 01/03/2027',
    );
    expect(scheduleText({ start, end, recurrence: null })).toBe('01/02/2027 van 11:30 tot 14:00');
    expect(scheduleText({ start, end: '2027-02-02T02:00', recurrence: null })).toBe(
      '01/02/2027 van 11:30 tot 02/02/2027 02:00',
    );
    expect(scheduleText({ start, end: null, recurrence: null })).toBe(
      'vanaf 01/02/2027 11:30, tot iemand het stopt',
    );
  });

  it('describes what repeats every month or year', () => {
    const text = (start: string, end: string, recurrence: Recurrence) =>
      scheduleText({ start, end, recurrence });
    const until = null;
    expect(
      text('2027-02-09T11:30', '2027-02-09T14:00', { monthly: 'weekday', until: '2027-12-31' }),
    ).toBe(
      'elke maand op de tweede dinsdag van 11:30 tot 14:00, vanaf 09/02/2027 tot en met 31/12/2027',
    );
    expect(text('2027-01-31T20:00', '2027-02-01T02:00', { monthly: 'date', until })).toBe(
      'elke maand op dag 31 (of de laatste dag) van 20:00 tot 02:00 (1 dag later), vanaf 31/01/2027',
    );
    expect(text('2027-02-26T20:00', '2027-02-26T22:00', { monthly: 'last_weekday', until })).toBe(
      'elke maand op de laatste vrijdag van 20:00 tot 22:00, vanaf 26/02/2027',
    );
    expect(text('2026-12-01T00:00', '2027-01-07T00:00', { yearly: true, until })).toBe(
      'elk jaar op 1 december van 00:00 tot 00:00 (37 dagen later), vanaf 01/12/2026',
    );
  });

  it('describes the hours of one item', () => {
    const always = { weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '00:00', endTime: '00:00' };
    expect(hoursText({ ...always, firstDate: '2026-12-01', lastDate: '2026-12-31' })).toBe(
      'elke dag de hele dag, vanaf 01/12/2026, tot en met 31/12/2026',
    );
  });

  it('says who wins an overlap', () => {
    const overlap = {
      type: 'overlap' as const,
      schedule: { id: 'a', name: 'Lunch' },
      firstAt: '2027-02-01T10:30:00.000Z',
      screens: ['Toog', 'Raam'],
    };
    expect(warningText({ ...overlap, wins: false })).toMatch(/Toog, Raam.*Dan speelt “Lunch”/);
    expect(warningText({ ...overlap, wins: true })).toMatch(/Dan speelt deze planning/);
  });

  it('shows whether screens lag behind the draft', () => {
    const published = { version: 2, publishedAt: '2027-02-01T10:30:00.000Z' };
    expect(publicationText({ published: null, hasChanges: true })).toBe('nog niet gepubliceerd');
    expect(publicationText({ published, hasChanges: true })).toBe('versie 2, met wijzigingen');
    expect(publicationText({ published, hasChanges: false })).toBe('versie 2');
  });
});

describe('players', () => {
  it('counts what needs attention', () => {
    const player = (status: 'online' | 'offline', problem: string | null = null) => ({
      ...{ status, problem },
    });
    expect(overviewText([player('online'), player('online', 'disk_full'), player('offline')])).toBe(
      '2 online, 1 offline, 1 met een probleem',
    );
  });

  it('explains problems, also ones from a newer player', () => {
    expect(problemText('disk_full')).toBe('de opslag is vol');
    expect(problemText('on_fire')).toBe('de player meldt een fout');
    expect(commandError('The screen does not respond.')).toBe('Het scherm reageert niet.');
    expect(commandError('Something else')).toBe('Something else');
  });

  it('says whether the newest content is on the screen', () => {
    const manifest = { active: 3, latest: 4 };
    expect(updateText({ heldVersion: null, manifest })).toBe('nieuwe inhoud nog niet actief');
    expect(updateText({ heldVersion: 2, manifest: { active: 4, latest: 4 } })).toBe(
      'teruggezet naar versie 2, bijgewerkt',
    );
    expect(updateText({ heldVersion: null, manifest: { active: null, latest: null } })).toBeNull();
  });

  it('tells what became of a command for a group', () => {
    expect(groupCommandText({ queued: 1, skipped: 0 })).toBe('Klaargezet voor 1 player.');
    expect(groupCommandText({ queued: 2, skipped: 1 })).toMatch(/2 players\. 1 overgeslagen/);
  });
});

describe('advertisements', () => {
  it('describes a booking', () => {
    const booking = {
      ...{ firstDate: '2027-02-01', lastDate: '2027-02-28', weekdays: [5, 6] },
      ...{ startTime: '17:00', endTime: '02:00' },
    };
    expect(bookingText(booking)).toBe(
      'elke vr, za van 17:00 tot 02:00, vanaf 01/02/2027 tot en met 28/02/2027',
    );
    const always = { ...booking, startTime: '00:00', endTime: '00:00' };
    expect(bookingText({ ...always, weekdays: [1, 2, 3, 4, 5, 6, 7] })).toBe(
      'elke dag de hele dag, vanaf 01/02/2027 tot en met 28/02/2027',
    );
  });

  it('counts plays against what was booked', () => {
    expect(playsText({ plays: 1200, maxPlays: null, maxPlaysPerDay: null })).toBe(
      '1.200 weergaven',
    );
    expect(playsText({ plays: 3, maxPlays: 5000, maxPlaysPerDay: 50 })).toBe(
      '3 van 5.000 weergaven, hoogstens 50 per dag op elk scherm',
    );
  });

  it('explains why an image does not play', () => {
    const misfit = { type: 'misfit' as const, creative: 'Poster', placement: 'Toog' };
    expect(campaignWarningText({ ...misfit, reason: 'orientation' })).toMatch(/verkeerde stand/);
    expect(campaignWarningText({ ...misfit, reason: 'too_long' })).toMatch(/te lang/);
  });
});

describe('invoices', () => {
  it('name months and count over a new year', () => {
    expect(monthLabel('2027-01')).toBe('januari 2027');
    expect(monthPlus('2027-01', -1)).toBe('2026-12');
    expect(monthPlus('2026-12', 12)).toBe('2027-12');
    expect(periodText('2027-01', null)).toBe('vanaf januari 2027');
    expect(periodText('2027-01', '2027-03')).toBe('vanaf januari 2027 tot en met maart 2027');
  });

  it('show amounts in euro', () => {
    expect(euros(123456).replace(/\s/g, ' ')).toBe('€ 1.234,56');
    expect(storageText({ usedBytes: 1.5 * 1024 ** 3, limitBytes: 50 * 1024 ** 3 })).toBe(
      '1,5 van 50 GB',
    );
  });
});

describe('shortDateTime', () => {
  const now = new Date(2026, 11, 30, 9, 0);

  it('leaves out the day when it was today', () => {
    expect(shortDateTime(new Date(2026, 11, 30, 1, 5).toISOString(), now)).toBe('01:05');
  });

  it('gives the day when it was not', () => {
    expect(shortDateTime(new Date(2026, 11, 29, 23, 55).toISOString(), now)).toBe('29/12, 23:55');
  });
});

describe('the television', () => {
  const tv = { wanted: 'on', byHand: false, answer: null } as const;

  it('is described with what it says itself, when that differs', () => {
    expect(tvText(tv)).toBe('aan');
    expect(tvText({ ...tv, wanted: 'off', answer: 'off' })).toBe('uit');
    expect(tvText({ wanted: 'off', byHand: true, answer: 'on' })).toBe(
      'uit, omdat iemand het vroeg. De tv zegt zelf dat ze aan staat',
    );
  });

  it('goes before what would play', () => {
    const playing = { type: 'playlist', id: 'x', name: 'Menu' } as const;
    expect(playingText({ playing, tv: null })).toBe('Menu');
    expect(playingText({ playing, tv: { ...tv, wanted: 'off' } })).toBe('Tv uit');
    expect(playingText({ playing: null, tv: { ...tv, wanted: 'input' } })).toBe(
      'Tv toont een ander toestel',
    );
  });

  it('has moments', () => {
    expect(momentText({ type: 'volume', volume: 40 })).toBe('Volume 40%');
    expect(momentText({ type: 'input', hdmi: 2 })).toBe('Tv op HDMI 2');
    const manifest = { active: 3, latest: 4 };
    expect(updateText({ heldVersion: null, manifest, waitsForNight: true })).toBe(
      'nieuwe inhoud wacht op de nacht',
    );
  });
});
