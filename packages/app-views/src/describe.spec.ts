import type { AppData, ScreenApp } from '@dsignos/contracts';
import { describe, expect, it } from 'vitest';
import { describeApp, wifiCode } from './describe.js';
import { textOf } from './node.js';

const LOOK = { language: 'nl', color: '#ffffff', accent: '#ffffff', background: null } as const;
const NOW = '2026-12-29T13:27:41Z';

function show(
  app: ScreenApp,
  now = NOW,
  data: AppData | null = null,
  timezone = 'Europe/Brussels',
) {
  const node = describeApp(app, { now: Date.parse(now), timezone, data });
  return node && textOf(node);
}

describe('the clock', () => {
  const clock = (changes: object): ScreenApp => ({
    type: 'clock',
    settings: {
      ...{ ...LOOK, face: 'digital', show: 'both', seconds: false, timezone: null, title: '' },
      ...changes,
    },
  });
  it('follows the timezone of the screen, or its own', () => {
    expect(show(clock({}))).toBe('14:27 Dinsdag 29 december');
    const tokyo = clock({ timezone: 'Asia/Tokyo', title: 'Tokio', show: 'time', seconds: true });
    expect(show(tokyo)).toBe('Tokio 22:27:41');
    expect(show(clock({ language: 'fr', show: 'date' }))).toBe('Mardi 29 décembre');
  });
});

describe('the countdown', () => {
  const countdown = (changes: object = {}): ScreenApp => ({
    type: 'countdown',
    settings: {
      ...{ ...LOOK, title: '', direction: 'down', at: '2027-01-01T00:00', seconds: true },
      ...{ timezone: 'Europe/Brussels', message: '' },
      ...changes,
    },
  });
  it('counts to the time on the clock of its own timezone', () => {
    expect(show(countdown())).toBe('2 dagen 09 uur 32 minuten 19 seconden');
    expect(show(countdown(), '2026-12-31T22:59:01Z')).toBe('59 seconden');
    expect(show(countdown({ seconds: false }), '2026-12-31T22:59:01Z')).toBe('1 minuut');
    expect(show(countdown({ timezone: 'UTC' }), '2026-12-31T22:59:00Z')).toBe(
      '1 uur 01 minuut 00 seconden',
    );
  });
  it('ends with its message, or shows nothing any more', () => {
    expect(show(countdown({ message: 'Gelukkig nieuwjaar!' }), '2026-12-31T23:00:00Z')).toBe(
      'Gelukkig nieuwjaar!',
    );
    expect(show(countdown(), '2026-12-31T23:00:00Z')).toBeNull();
  });
  it('can count up', () => {
    const since = countdown({ direction: 'up', at: '2026-12-28T14:27', seconds: false });
    expect(show(since)).toBe('1 dag 00 uur 00 minuten');
    expect(show(countdown({ direction: 'up' }))).toBe('0 seconden');
  });
});

it('writes a wifi code that phones understand, whatever the name and password hold', () => {
  const network = { ssid: 'Café; "Toog"', password: 'a:b\\c,d1', hidden: true } as const;
  expect(wifiCode({ ...network, security: 'wpa' })).toBe(
    'WIFI:T:WPA;S:Café\\; \\"Toog\\";P:a\\:b\\\\c\\,d1;H:true;;',
  );
  const open = { ...network, ssid: 'Gasten', hidden: false, security: 'open' } as const;
  expect(wifiCode(open)).toBe('WIFI:T:nopass;S:Gasten;;');
});

describe('the weather', () => {
  const weather = (kind: 'now' | 'hours' | 'days'): ScreenApp => ({
    type: 'weather',
    settings: { ...LOOK, show: kind },
  });
  const data: AppData = {
    ...{ type: 'weather', place: 'Gent', attribution: 'Bron' },
    hours: Array.from({ length: 24 }, (_, i) => ({
      at: new Date(Date.parse('2026-12-29T12:00:00Z') + i * 3600_000).toISOString(),
      ...{ temperature: i - 0.4, icon: 'rain' as const },
    })),
    days: ['2026-12-28', '2026-12-29', '2026-12-30'].map((date, i) => ({
      ...{ date, min: i - 1, max: i + 5, icon: 'cloudy' as const },
    })),
  };
  it('starts at this moment, in the time of the screen', () => {
    expect(show(weather('now'), NOW, data)).toBe('Gent 1° Regen 0° / 6° Bron');
    expect(show(weather('hours'), NOW, data)).toMatch(/^Gent 14:00 1° 16:00 3° /);
    expect(show(weather('days'), NOW, data)).toBe('Gent Di 6° 0° Wo 7° 1° Bron');
  });
  it('is gone when nothing was fetched, or when it is too old', () => {
    expect(show(weather('now'))).toBeNull();
    expect(show(weather('now'), '2026-12-30T10:00:00Z', data)).not.toBeNull();
    expect(show(weather('now'), '2026-12-30T12:00:00Z', data)).toBeNull();
    expect(show(weather('hours'), '2026-12-30T12:00:00Z', data)).toBeNull();
    expect(show(weather('days'), '2026-12-31T12:00:00Z', data)).toBeNull();
    // The clock of the player is far behind.
    expect(show(weather('now'), '2026-12-29T08:00:00Z', data)).toBeNull();
  });
});

describe('the agenda', () => {
  const agenda = (changes: object = {}): ScreenApp => ({
    type: 'agenda',
    settings: { ...LOOK, title: '', days: 3, maxEvents: 5, showLocation: true, ...changes },
  });
  const event = (title: string, start: string, end: string, allDay = false) => ({
    ...{ title, allDay, location: 'Zaal 1' },
    ...{ start: `2026-12-${start}:00.000Z`, end: `2026-12-${end}:00.000Z` },
  });
  const data: AppData = {
    ...{ type: 'agenda', until: '2027-01-10T00:00:00.000Z' },
    events: [
      event('Gisteren', '28T10:00', '28T11:00'),
      event('Kermis', '27T23:00', '30T23:00', true),
      event('Quiz', '29T19:00', '29T22:00'),
      event('Yoga', '30T09:00', '30T10:00'),
      event('Later', '31T23:30', '31T23:45'),
    ],
  };
  it('groups by day what goes on and what comes, up to the chosen day', () => {
    expect(show(agenda({ showLocation: false }), NOW, data)).toBe(
      'Vandaag hele dag Kermis 20:00 Quiz Morgen 10:00 Yoga',
    );
    expect(show(agenda({ days: 1, maxEvents: 1 }), NOW, data)).toBe(
      'Vandaag hele dag Kermis Zaal 1',
    );
    expect(show(agenda(), '2026-12-30T23:00:00Z', data)).toBe('Morgen 00:30 Later Zaal 1');
  });
  it('says so when nothing is planned, but not when it cannot know', () => {
    expect(show(agenda(), '2027-01-05T00:00:00Z', data)).toBe('Geen activiteiten gepland');
    expect(show(agenda(), '2027-01-10T00:00:00Z', data)).toBeNull();
    expect(show(agenda())).toBeNull();
  });
});
