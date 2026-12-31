import type { WebsiteStats } from '@dsignos/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { bodyOf, type Client, Harness } from './support/harness.js';

let harness: Harness;
let admin: Client;
beforeAll(async () => {
  harness = await Harness.start();
  admin = await harness.staff('platform_admin');
});
beforeEach(async () => {
  await harness.db.websiteCount.deleteMany();
});
afterAll(() => harness.stop());

const COMPUTER = 'Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0';
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Mobile/15E148';

/** As the web server of the website passes it on: without cookies, Origin or address. */
const send = (event: object, userAgent = COMPUTER) =>
  request(harness.app.getHttpServer())
    .post('/api/v1/platform/website/events')
    .set('User-Agent', userAgent)
    .send(event);
const view = (source: string | null, page = '/') => ({ type: 'view', page, source });
const stats = (days = 7) =>
  bodyOf<WebsiteStats>(admin.get(`/platform/website/stats?days=${days}`).expect(200));

it('counts visits, pages, sources, devices and clicks for a demo', async () => {
  await send(view('www.google.com')).expect(204);
  await send(view('google.com'), PHONE).expect(204);
  await send(view('')).expect(204);
  await send(view(null, '/privacy.html')).expect(204);
  await send({ type: 'demo', way: 'mail' }).expect(204);
  const { days, ...counted } = await stats();
  expect(counted).toEqual({
    totals: { visits: 3, views: 4, demos: 1 },
    previous: { visits: 0, views: 0, demos: 0 },
    sources: [
      { value: 'google.com', count: 2 },
      { value: '', count: 1 },
    ],
    pages: [
      { value: '/', count: 3 },
      { value: '/privacy.html', count: 1 },
    ],
    devices: [
      { value: 'computer', count: 2 },
      { value: 'phone', count: 1 },
    ],
  });
  expect(days).toHaveLength(7);
  expect(days.map(({ visits }) => visits)).toEqual([0, 0, 0, 0, 0, 0, 3]);
});

it('compares with the days before', async () => {
  await send(view('')).expect(204);
  const today = (await stats()).days.at(-1)!.date;
  const ago = (days: number) => new Date(Date.parse(today) - days * 86_400_000);
  await harness.db.websiteCount.createMany({
    data: [6, 7, 13, 14].map((days) => ({
      ...{ day: ago(days), kind: 'source', value: 'x.be', count: 10 ** (days % 3) },
    })),
  });
  const { totals, previous, days } = await stats();
  expect(totals.visits).toBe(1 + 1);
  expect(previous.visits).toBe(10 + 10);
  expect(days[0]).toEqual({ date: ago(6).toISOString().slice(0, 10), visits: 1 });
});

it('leaves out robots and refuses what the website never sends', async () => {
  await send(view(''), 'Mozilla/5.0 (compatible; Googlebot/2.1)').expect(204);
  await send(view('', '/wp-admin')).expect(400);
  await send(view('<script>')).expect(400);
  await send({ ...view(''), email: 'iemand@example.test' }).expect(400);
  await send(view('')).set('Origin', 'https://ergens-anders.be').expect(403);
  expect((await stats()).totals).toEqual({ visits: 0, views: 0, demos: 0 });
});

it('keeps a limited number of sources for one day', async () => {
  await send(view('eerste.be')).expect(204);
  const { day } = await harness.db.websiteCount.findFirstOrThrow();
  await harness.db.websiteCount.createMany({
    data: Array.from({ length: 99 }, (_, i) => ({
      ...{ day, kind: 'source', value: `s${i}.be`, count: 1 },
    })),
  });
  await send(view('nieuw.be')).expect(204);
  await send(view('eerste.be')).expect(204);
  const { sources } = await stats();
  expect(sources).toHaveLength(101);
  expect(sources[0]).toEqual({ value: 'eerste.be', count: 2 });
  expect(sources).toContainEqual({ value: '*', count: 1 });
});

it('is only for platform admins', async () => {
  const owner = await harness.member(await harness.createTenant(), 'owner');
  await owner.get('/platform/website/stats').expect(403);
  const agent = await harness.staff('support_agent');
  await agent.get('/platform/website/stats').expect(403);
  await harness.client().get('/platform/website/stats').expect(401);
  await admin.get('/platform/website/stats?days=8').expect(400);
});
