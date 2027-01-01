import { DURATION_STEPS, websiteSectionSchema, type WebsiteStep } from '@dsignos/contracts';
import { describe, expect, it } from 'vitest';
import {
  byChannel,
  byWeekday,
  channelOf,
  countryName,
  durationName,
  durationText,
  languageName,
  nameOf,
  share,
  stepName,
} from './website';

describe('numbers of the website', () => {
  it.each([
    ['', 'Rechtstreeks'],
    ['google.be', 'Zoekmachines'],
    ['com.google.android.googlequicksearchbox', 'Zoekmachines'],
    ['gemini.google.com', 'AI-assistenten'],
    ['l.facebook.com', 'Sociale media'],
    ['t.co', 'Sociale media'],
    ['lnkd.in', 'Sociale media'],
    ['notfacebook.com', 'Andere websites'],
    ['horecanieuws.be', 'Andere websites'],
  ])('puts %j under %s', (source, channel) => {
    expect(channelOf(source)).toBe(channel);
  });

  it('adds up what belongs together', () => {
    expect(
      byChannel([
        { value: 'google.be', count: 2, demos: 1 },
        { value: '', count: 4, demos: 0 },
        { value: 'bing.com', count: 3, demos: 1 },
      ]),
    ).toEqual([
      { value: 'Zoekmachines', count: 5, demos: 2 },
      { value: 'Rechtstreeks', count: 4, demos: 0 },
    ]);
    // A Thursday, a Friday and a Sunday.
    const days = ['2026-12-31', '2027-01-01', '2027-01-03'].map((date) => ({ date, visits: 2 }));
    expect(byWeekday(days)).toEqual([0, 0, 0, 2, 2, 0, 2]);
  });

  it('names every part of the page and every duration', () => {
    for (const section of websiteSectionSchema.options)
      expect(nameOf('section', section)).not.toBe(section);
    expect(DURATION_STEPS.map((step) => durationName(String(step)))).toEqual([
      'Minder dan 10 s',
      '10 s tot 30 s',
      '30 s tot 1 min',
      '1 min tot 3 min',
      'Langer dan 3 min',
    ]);
    expect(durationText(0)).toBe('0 s');
    expect(durationText(83.4)).toBe('1 min 23 s');
    expect(nameOf('source', 'horecanieuws.be')).toBe('horecanieuws.be');
    expect([languageName('nl'), languageName('')]).toEqual(['Nederlands', 'Onbekend']);
    expect([share(1, 3), share(0, 0)]).toEqual(['33%', '']);
  });
});

it('names countries and what a visitor did', () => {
  expect([countryName('BE'), countryName('')]).toEqual(['België', 'Onbekend']);
  const steps: WebsiteStep[] = [
    { kind: 'page', value: '/' },
    { kind: 'section', value: 'prijzen' },
    { kind: 'demo', value: 'mail' },
  ];
  expect(steps.map(stepName)).toEqual([
    'Startpagina',
    'zag “Prijzen”',
    'klikte op “E-mailadres (demo)”',
  ]);
});
