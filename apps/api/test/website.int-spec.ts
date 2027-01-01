import { randomUUID } from 'node:crypto';
import type { Page, WebsiteStats, WebsiteVisit, WebsiteVisitorStats } from '@dsignos/contracts';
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
  await harness.db.websiteVisitor.deleteMany();
});
afterAll(() => harness.stop());

const COMPUTER = 'Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0';
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Mobile/15E148';

/** As the web server of the website passes it on: without cookies, Origin or address. */
const send = (event: object, userAgent = COMPUTER) =>
  request(harness.app.getHttpServer())
    .post('/api/v1/website/events')
    .set('User-Agent', userAgent)
    .send(event);
const view = (source: string | null, page = '/') => ({ type: 'view', page, source });
const viewed = (source: string) => ({ page: '/', source });
const stats = (days = 7) =>
  bodyOf<WebsiteStats>(admin.get(`/platform/website/stats?days=${days}`).expect(200));

const NOTHING = { visits: 0, views: 0, demos: 0, measured: 0, bounces: 0, secondsPerPage: null };

it('counts visits with where they came from and what was used', async () => {
  await send(view('www.google.com')).set('Accept-Language', 'nl-BE,nl;q=0.9').expect(204);
  await send({ ...view('google.com'), campaign: 'Flyer / opening' }, PHONE).expect(204);
  await send(view('')).set('Accept-Language', 'fr').expect(204);
  await send(view(null, '/privacy.html')).expect(204);
  const { totals, previous, days, hours, ...counted } = await stats();
  expect(totals).toEqual({ ...NOTHING, visits: 3, views: 4 });
  expect(previous).toEqual(NOTHING);
  expect(days.map(({ visits }) => visits)).toEqual([0, 0, 0, 0, 0, 0, 3]);
  expect(hours).toHaveLength(24);
  expect(hours.reduce((sum, count) => sum + count, 0)).toBe(3);
  expect(counted).toEqual({
    sources: [
      { value: 'google.com', count: 2, demos: 0 },
      { value: '', count: 1, demos: 0 },
    ],
    campaigns: [{ value: 'flyer / opening', count: 1, demos: 0 }],
    pages: [
      { value: '/', count: 3, seconds: null },
      { value: '/privacy.html', count: 1, seconds: null },
    ],
    ...{ sections: [], durations: [], clicks: [] },
    devices: [
      { value: 'computer', count: 2 },
      { value: 'phone', count: 1 },
    ],
    browsers: [
      { value: 'Firefox', count: 2 },
      { value: 'other', count: 1 },
    ],
    systems: [
      { value: 'Linux', count: 2 },
      { value: 'iOS', count: 1 },
    ],
    languages: [
      { value: '', count: 1 },
      { value: 'fr', count: 1 },
      { value: 'nl', count: 1 },
    ],
  });
});

it('counts what visitors looked at, and which source led to a demo', async () => {
  const leave = (seconds: number, visit: object | null) => ({
    ...{ type: 'leave', page: '/', seconds, visit },
  });
  await send(view('google.com')).expect(204);
  await send(leave(0, { bounced: true, sections: [] })).expect(204);
  const sections = ['horeca', 'prijzen', 'prijzen'];
  await send(leave(45, { bounced: false, sections })).expect(204);
  await send(leave(15, null)).expect(204);
  await send({ type: 'demo', way: 'mail', source: 'google.com', campaign: 'flyer' }).expect(204);
  await send({ type: 'demo', way: 'phone', source: null }).expect(204);
  await send({ type: 'click', on: 'look' }).expect(204);
  const counted = await stats();
  expect(counted.totals).toEqual({
    ...{ visits: 1, views: 1, demos: 2, measured: 2, bounces: 1, secondsPerPage: 20 },
  });
  expect(counted.pages).toEqual([{ value: '/', count: 1, seconds: 20 }]);
  expect(counted.sections).toEqual([
    { value: 'horeca', count: 1 },
    { value: 'prijzen', count: 1 },
  ]);
  expect(counted.durations).toEqual([
    { value: '0', count: 1 },
    { value: '30', count: 1 },
  ]);
  expect(counted.clicks).toEqual([
    { value: 'mail', count: 1 },
    { value: 'phone', count: 1 },
    { value: 'look', count: 1 },
  ]);
  expect(counted.sources).toEqual([{ value: 'google.com', count: 1, demos: 1 }]);
  expect(counted.campaigns).toEqual([{ value: 'flyer', count: 0, demos: 1 }]);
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
  await send({ ...view(''), campaign: 'iemand@example.test' }).expect(400);
  await send({ type: 'leave', page: '/', seconds: 99_999, visit: null }).expect(400);
  await send(view('')).set('Origin', 'https://ergens-anders.be').expect(403);
  expect((await stats()).totals).toEqual(NOTHING);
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
  expect(sources[0]).toEqual({ value: 'eerste.be', count: 2, demos: 0 });
  expect(sources).toContainEqual({ value: '*', count: 1, demos: 0 });
});

/** Somebody who agreed to cookies. Each call is a new visit of the same person. */
const visitorFrom = (timeZone = 'Europe/Brussels') => {
  const visitor = randomUUID();
  return { visitor, visit: () => ({ visitor, visit: randomUUID(), timeZone }) };
};
const visitorStats = (days = 7) =>
  bodyOf<WebsiteVisitorStats>(admin.get(`/platform/website/visitors?days=${days}`).expect(200));
const visits = (query = '') =>
  bodyOf<Page<WebsiteVisit>>(admin.get(`/platform/website/visits?${query}`).expect(200));
const page = (value: string, seconds: number | null = null) => ({ kind: 'page', value, seconds });

it('follows the path of a visitor who agreed, over more than one visit', async () => {
  const { visitor, visit } = visitorFrom();
  const first = visit();
  const accepted = await send({ type: 'accept', ...viewed('www.google.com'), who: first });
  expect(accepted.status).toBe(204);
  expect(accepted.headers['set-cookie']?.[0]).toMatch(
    new RegExp(`^dsignos_cookies=${visitor}; Max-Age=15552000; Path=/;.*SameSite=Lax`),
  );
  await send({ type: 'section', section: 'prijzen', who: first }).expect(204);
  const visited = { bounced: false, sections: ['prijzen'] };
  const leave = { type: 'leave', page: '/', seconds: 40 };
  await send({ ...leave, visit: visited, who: first }).expect(204);
  await send({ ...view(null, '/privacy.html'), who: first }).expect(204);
  const second = visit();
  await send({ ...view('', '/'), campaign: 'flyer', who: second }, PHONE).expect(204);
  await send({ type: 'demo', way: 'mail', source: '', who: second }).expect(204);
  const other = visitorFrom('Europe/Amsterdam').visit();
  await send({ ...view(''), who: other }).expect(204);
  await send({ type: 'refuse', visitor: null }).expect(204);

  const counted = await visitorStats();
  expect(counted.totals).toEqual({ visitors: 2, returning: 1, visits: 3, demos: 1 });
  expect(counted.previous).toEqual({ visitors: 0, returning: 0, visits: 0, demos: 0 });
  expect(counted.consent).toEqual([
    { value: 'no', count: 1 },
    { value: 'yes', count: 1 },
  ]);
  expect(counted.countries).toEqual([
    { value: 'BE', count: 1, demos: 1 },
    { value: 'NL', count: 1, demos: 0 },
  ]);
  expect(counted.routes).toHaveLength(3);
  expect(counted.routes).toContainEqual({
    steps: [
      { kind: 'page', value: '/' },
      { kind: 'demo', value: 'mail' },
    ],
    count: 1,
  });
  expect(counted.beforeDemo).toMatchObject({ visits: 2 });
  expect((await visitorStats(365)).previous).toBeNull();
  // Agreeing is not one more visit.
  expect((await stats()).totals).toMatchObject({ visits: 2, views: 3 });

  const { items } = await visits(`visitor=${visitor}`);
  expect(items).toMatchObject([
    {
      ...{ id: second.visit, number: 2, campaign: 'flyer', device: 'phone', country: 'BE' },
      steps: [page('/'), { kind: 'demo', value: 'mail', seconds: null }],
    },
    {
      ...{ id: first.visit, visitor, number: 1, source: 'google.com', browser: 'Firefox' },
      steps: [
        page('/', 40),
        { kind: 'section', value: 'prijzen', seconds: null },
        page('/privacy.html'),
      ],
    },
  ]);
  const newest = await visits('limit=1');
  expect(newest.items.map(({ id }) => id)).toEqual([other.visit]);
  const rest = await visits(`cursor=${newest.nextCursor}`);
  expect(rest.items.map(({ id }) => id)).toEqual([second.visit, first.visit]);
});

it('forgets a visitor who withdraws, and keeps nothing about who never agreed', async () => {
  const { visitor, visit } = visitorFrom();
  const who = visit();
  await send({ ...view(''), who }).expect(204);
  const other = visitorFrom().visit();
  await send({ ...view(''), who: other }).expect(204);
  const refused = await send({ type: 'refuse', visitor }).expect(204);
  expect(refused.headers['set-cookie']?.[0]).toMatch(/^dsignos_cookies=nee; Max-Age=15552000;/);
  // Still on its way when the visitor withdrew.
  await send({ type: 'section', section: 'demo', who }).expect(204);
  await send(view('')).expect(204);
  await send({ ...view(''), who: visit() }, 'Googlebot/2.1').expect(204);
  expect((await visits()).items.map(({ id }) => id)).toEqual([other.visit]);
  expect(await harness.db.websiteVisitor.count()).toBe(1);
  expect(await harness.db.websiteStep.count()).toBe(1);
  expect((await visitorStats()).consent).toEqual([{ value: 'withdrawn', count: 1 }]);
});

it('keeps a limited number of steps of one visit, and refuses a strange visitor', async () => {
  const who = visitorFrom().visit();
  await send({ ...view(''), who }).expect(204);
  await harness.db.websiteStep.createMany({
    data: Array.from({ length: 199 }, () => ({
      ...{ visitId: who.visit, at: new Date(), kind: 'click', value: 'look' },
    })),
  });
  await send({ type: 'click', on: 'look', who }).expect(204);
  expect(await harness.db.websiteStep.count()).toBe(200);
  await send({ ...view(''), who: { ...who, visitor: 'wietse' } }).expect(400);
  await send({ ...view(''), who: { ...who, name: 'iemand' } }).expect(400);
});

it('is only for platform admins', async () => {
  const owner = await harness.member(await harness.createTenant(), 'owner');
  await owner.get('/platform/website/stats').expect(403);
  const agent = await harness.staff('support_agent');
  await agent.get('/platform/website/stats').expect(403);
  await harness.client().get('/platform/website/stats').expect(401);
  for (const list of ['visitors', 'visits']) {
    await owner.get(`/platform/website/${list}`).expect(403);
    await agent.get(`/platform/website/${list}`).expect(403);
  }
  await admin.get('/platform/website/stats?days=8').expect(400);
});
