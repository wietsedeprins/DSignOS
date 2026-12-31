import { randomUUID } from 'node:crypto';
import type { WeatherSource } from '@dsignos/contracts';
import type { PrismaClient } from '@dsignos/database';
import { parseEnv } from '@dsignos/server-kit';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADDRESS_CHECKS, AppFeeds, CALENDAR_FETCH } from '../src/apps/app-feeds.js';
import { FeedError } from '../src/apps/feed-error.js';
import { WEATHER_PROVIDER } from '../src/apps/weather.js';
import { DATABASE } from '../src/database.js';
import { workerEnvSchema } from '../src/env.js';
import { WorkerModule } from '../src/worker.module.js';

const MINUTE = 60_000;
const NOW = new Date();
const later = (minutes: number) => new Date(NOW.getTime() + minutes * MINUTE);
const LOOK = { language: 'nl', color: '#ffffff', accent: '#ffffff', background: null };
const URL = 'https://calendar.example/private-a1b2c3/basic.ics';

let app: INestApplication;
let db: PrismaClient;
let feeds: AppFeeds;
const logged: unknown[] = [];
const fetchCalendar = vi.fn<(url: string) => Promise<string>>();
const checkAddress = vi.fn<(url: string) => Promise<void>>();
const forecast = vi.fn((place: WeatherSource) =>
  Promise.resolve({
    data: {
      ...{ type: 'weather' as const, place: place.name, attribution: 'Test' },
      ...{ hours: [], days: [] },
    },
    expires: later(60),
  }),
);

beforeAll(async () => {
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation((...args) => void logged.push(args));
  }
  // Only the rounds of this test may take the work.
  vi.spyOn(AppFeeds.prototype, 'onApplicationBootstrap').mockImplementation(() => undefined);
  const QUEUE_PREFIX = `test-${randomUUID()}`;
  const env = parseEnv(workerEnvSchema, { ...process.env, CLAMD_URL: '', QUEUE_PREFIX });
  const module = await Test.createTestingModule({ imports: [WorkerModule.forRoot(env)] })
    .overrideProvider(CALENDAR_FETCH)
    .useValue(fetchCalendar)
    .overrideProvider(WEATHER_PROVIDER)
    .useValue({ forecast })
    .overrideProvider(ADDRESS_CHECKS)
    .useValue({ webpage: checkAddress, stream: checkAddress, radio: checkAddress })
    .compile();
  app = module.createNestApplication();
  await app.init();
  db = app.get<PrismaClient>(DATABASE);
  feeds = app.get(AppFeeds);
});
afterAll(() => app.close());

const compact = (time: Date) => time.toISOString().replace(/[-:]|\.\d+/g, '');
const calendar = (title: string) =>
  [
    ...['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:1', `SUMMARY:${title}`],
    ...[`DTSTART:${compact(later(60))}`, `DTEND:${compact(later(120))}`],
    ...['END:VEVENT', 'END:VCALENDAR'],
  ].join('\r\n');

beforeEach(async () => {
  await db.appFeed.updateMany({ data: { nextFetchAt: new Date('2099-01-01') } });
  fetchCalendar.mockReset().mockResolvedValue(calendar('Quiz'));
  forecast.mockClear();
  checkAddress.mockReset().mockResolvedValue(undefined);
});

async function newApp(type: 'agenda' | 'weather' = 'agenda', status = 'active') {
  const tenant = await db.tenant.create({ data: { name: 'Test', slug: randomUUID(), status } });
  const source = type === 'agenda' ? { url: URL } : { name: 'Gent', latitude: 51, longitude: 3.7 };
  const { id: appId } = await db.app.create({
    data: {
      ...{ tenantId: tenant.id, name: 'App', type, settings: LOOK, source },
      feeds: { create: { stage: 'draft', nextFetchAt: NOW } },
    },
  });
  const where = { tenantId_appId_stage: { tenantId: tenant.id, appId, stage: 'draft' } };
  return { where, feed: () => db.appFeed.findUniqueOrThrow({ where }) };
}

describe('app data', () => {
  it('is fetched when it is time, and not before', async () => {
    const [agenda, weather] = [await newApp(), await newApp('weather')];
    await feeds.run(NOW);
    const found = await agenda.feed();
    expect(found).toMatchObject({ problem: null, fetchedAt: NOW });
    expect(found.data).toMatchObject({ type: 'agenda', events: [{ title: 'Quiz' }] });
    expect((await weather.feed()).data).toMatchObject({ type: 'weather', place: 'Gent' });

    fetchCalendar.mockResolvedValue(calendar('Karaoke'));
    await feeds.run(later(10));
    expect(fetchCalendar).toHaveBeenCalledTimes(1);
    await feeds.run(later(20));
    expect((await agenda.feed()).data).toMatchObject({ events: [{ title: 'Karaoke' }] });
    // The source said that it has nothing newer for an hour.
    expect(forecast).toHaveBeenCalledTimes(1);
  });

  it('stays when the source fails, and is asked for less and less often', async () => {
    const { feed } = await newApp();
    await feeds.run(NOW);
    fetchCalendar.mockRejectedValue(new FeedError('refused'));
    await feeds.run(later(20));
    const first = await feed();
    expect(first).toMatchObject({ problem: 'refused', failures: 1, fetchedAt: NOW });
    expect(first.data).toMatchObject({ events: [{ title: 'Quiz' }] });
    expect(first.nextFetchAt).toEqual(later(25));
    await feeds.run(later(25));
    expect((await feed()).nextFetchAt).toEqual(later(35));
    fetchCalendar.mockResolvedValue(calendar('Terug'));
    await feeds.run(later(35));
    expect(await feed()).toMatchObject({ problem: null, failures: 0 });
    // The address gives access to the whole calendar.
    expect(JSON.stringify(logged)).not.toContain('a1b2c3');
  });

  it('of an old address never lands on a new one', async () => {
    const { feed, where } = await newApp();
    fetchCalendar.mockImplementation(async () => {
      await db.appFeed.update({ where, data: { revision: { increment: 1 } } });
      return calendar('Van een ander');
    });
    await feeds.run(NOW);
    expect(await feed()).toMatchObject({ data: null, fetchedAt: null });
  });

  it('comes from the published address for screens, and from the new one for the draft', async () => {
    const { where } = await newApp();
    const { tenantId, appId } = where.tenantId_appId_stage;
    await db.app.update({
      where: { tenantId_id: { tenantId, id: appId } },
      data: {
        ...{ publishedSettings: LOOK, publishedSource: { url: 'https://calendar.example/old' } },
        ...{ publishedVersion: 1, publishedAt: NOW },
        feeds: { create: { stage: 'published', nextFetchAt: NOW } },
      },
    });
    fetchCalendar.mockImplementation((url) =>
      Promise.resolve(calendar(url === URL ? 'Nieuw' : 'Oud')),
    );
    await feeds.run(NOW);
    const found = await db.appFeed.findMany({ where: { appId }, orderBy: { stage: 'asc' } });
    expect(found).toMatchObject([
      { stage: 'draft', data: { events: [{ title: 'Nieuw' }] } },
      { stage: 'published', data: { events: [{ title: 'Oud' }] } },
    ]);
  });

  it('is not fetched for a customer that has stopped', async () => {
    await newApp('agenda', 'suspended');
    await feeds.run(NOW);
    expect(fetchCalendar).not.toHaveBeenCalled();
  });

  it.each(['webpage', 'stream', 'radio'])('is only a check for a %s', async (type) => {
    const tenant = await db.tenant.create({ data: { name: 'Test', slug: randomUUID() } });
    const settings = { url: 'https://www.example.be/' };
    const { id: appId } = await db.app.create({
      data: {
        ...{ tenantId: tenant.id, name: 'Site', type, settings },
        feeds: { create: { stage: 'draft', nextFetchAt: NOW } },
      },
    });
    const where = { tenantId_appId_stage: { tenantId: tenant.id, appId, stage: 'draft' } };
    await feeds.run(NOW);
    expect(checkAddress).toHaveBeenCalledWith(settings.url);
    const found = await db.appFeed.findUniqueOrThrow({ where });
    expect(found).toMatchObject({ data: null, fetchedAt: NOW, problem: null });

    checkAddress.mockRejectedValue(new FeedError('no_embedding'));
    await feeds.run(later(7 * 60));
    expect(await db.appFeed.findUniqueOrThrow({ where })).toMatchObject({
      problem: 'no_embedding',
    });
  });

  it('is fetched once when two workers look at the same time', async () => {
    for (let i = 0; i < 12; i++) await newApp();
    await Promise.all([feeds.run(NOW), feeds.run(NOW)]);
    expect(fetchCalendar).toHaveBeenCalledTimes(12);
  });
});
