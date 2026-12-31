import { randomUUID } from 'node:crypto';
import {
  type AiStatus,
  type CreatedApiKey,
  type CurrentTenant,
  type CustomerBilling,
  type Feature,
  featureSchema,
  type MediaDetail,
  type Plan,
  type Playlist,
  type PlaylistDetail,
  type Schedule,
  type ScreenGroup,
} from '@dsignos/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiProvider } from '../src/ai/ai-provider.js';
import { createOwner, newPlayer } from './support/device.js';
import { bodyOf, type Client, Harness } from './support/harness.js';

const ai: AiProvider = {
  ask: ({ data }) =>
    Promise.resolve({ value: data as never, model: 'fake', inputTokens: 1, outputTokens: 1 }),
};

let harness: Harness;
let admin: Client;
beforeAll(async () => {
  harness = await Harness.start({ aiProvider: ai, env: { AI_MONTHLY_REQUESTS: 7 } });
  admin = await harness.staff('platform_admin');
});
afterAll(() => harness.stop());

const REFUSED = { error: { code: 'FEATURE_NOT_IN_PLAN' } };
const EVENING = {
  ...{ weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '17:00', endTime: '19:00' },
  ...{ firstDate: null, lastDate: null },
};
const month = new Date().toISOString().slice(0, 7);

const planNamed = async (name: string): Promise<Plan> => {
  const plans = await bodyOf<Plan[]>(admin.get('/platform/plans').expect(200));
  const found = plans.find((plan) => plan.name === name);
  if (!found) throw new Error(`There is no plan ${name}`);
  return found;
};
const subscribe = (tenantId: string, { id }: Plan) =>
  admin
    .put(`/platform/tenants/${tenantId}/subscription`, {
      ...{ planId: id, screenPriceCents: 900, firstMonth: month },
    })
    .expect(({ status }) => expect(status).toBeLessThan(300));
const give = (tenantId: string, features: string[], client = admin) =>
  client.put(`/platform/tenants/${tenantId}/extra-features`, { features });
const featuresOf = async (owner: Client) =>
  (await bodyOf<CurrentTenant>(owner.get('/tenants/current').expect(200))).features;

/** What a customer needs to try everything. */
async function setUp() {
  const { owner, tenantId } = await createOwner(harness);
  const mediaId = await harness.readyMedia(tenantId);
  const { id: playlist } = await bodyOf<Playlist>(
    owner.post('/playlists', { name: 'Lunch' }).expect(201),
  );
  await owner.patch(`/playlists/${playlist}`, { items: [{ mediaId }] }).expect(200);
  await owner.post(`/playlists/${playlist}/publish`).expect(200);
  const { id: layout } = await bodyOf<{ id: string }>(
    owner.post('/layouts', { name: 'Start', width: 1920, height: 1080 }).expect(201),
  );
  const { id: category } = await bodyOf<{ id: string }>(
    owner.post('/catalog/categories', { name: 'Bier' }).expect(201),
  );
  const { id: group } = await bodyOf<ScreenGroup>(
    owner.post('/screen-groups', { name: 'Wand' }).expect(201),
  );
  const { id: player } = await newPlayer(owner);
  const content = { type: 'playlist', id: playlist };
  const targets = [{ type: 'player', id: player }];
  const takeover = {
    ...{ name: 'Match', level: 'takeover', content, targets, timezone: 'Europe/Brussels' },
    ...{ start: '2031-01-01T11:30', end: '2031-01-01T14:00', recurrence: null },
  };
  const zone = {
    ...{ name: 'Knop', x: 0, y: 0, width: 960, height: 1080, fit: 'cover', action: null },
    content: { type: 'media', id: mediaId },
  };
  const page = { url: 'https://www.example.be/', zoom: 100, top: 0, refreshMinutes: 60 };
  /** One way or more to add something of each feature. */
  const attempts: Record<Feature, (() => PromiseLike<{ status: number; body: unknown }>)[]> = {
    promotions: [
      () =>
        owner.post('/catalog/promotions', {
          ...{ name: 'Happy hour', discount: { type: 'percent', percent: 20 }, enabled: true },
          ...{ ...EVENING, categoryIds: [category], productIds: [] },
        }),
    ],
    product_import: [
      () => owner.post('/catalog/import', { rows: [{ category: 'Bier', name: 'Tripel' }] }),
    ],
    smart_playlists: [
      () => owner.patch(`/playlists/${playlist}`, { items: [{ mediaId, when: EVENING }] }),
      () => owner.patch(`/playlists/${playlist}`, { items: [{ mediaId, screenTags: ['toog'] }] }),
      () => owner.patch(`/playlists/${playlist}`, { items: [{ tag: 'zomer' }] }),
      () => owner.patch(`/media/${mediaId}`, { when: EVENING }),
    ],
    takeovers: [() => owner.post('/schedules', takeover)],
    live: [() => owner.post('/apps', { name: 'Site', type: 'webpage', settings: page })],
    ads: [
      () => owner.post('/advertisers', { name: randomUUID() }),
      () =>
        owner.post('/ad-placements', {
          ...{ name: 'Tussen', orientation: 'landscape', durationMs: 10_000 },
        }),
    ],
    assistants: [() => owner.post('/api-keys', { name: 'Hulp', access: 'operate', days: 30 })],
    interactive: [
      () => owner.patch(`/layouts/${layout}`, { zones: [{ ...zone, action: { type: 'home' } }] }),
      () => owner.patch(`/screen-groups/${group}`, { sync: { mode: 'together' } }),
      () =>
        owner.post('/triggers', {
          ...{ name: 'Bel', input: { type: 'pin', pin: 17 }, seconds: 20, enabled: true },
          ...{ content, targets },
        }),
    ],
  };
  return { ...{ owner, tenantId, mediaId, playlist, takeover, attempts } };
}
type Setup = Awaited<ReturnType<typeof setUp>>;

/** Which features can be used. Every way to use one must give the same answer. */
async function usable({ attempts }: Setup): Promise<Feature[]> {
  const found: Feature[] = [];
  for (const feature of featureSchema.options) {
    const answers = [];
    for (const attempt of attempts[feature]) answers.push(await attempt());
    if (answers.every(({ status }) => status < 300)) found.push(feature);
    else {
      for (const { status, body } of answers) {
        expect({ feature, status, body }).toMatchObject({ feature, status: 403, body: REFUSED });
      }
    }
  }
  return found;
}

const ZAAK = featureSchema.options.filter((feature) => feature !== 'interactive');

describe('the plans on offer', () => {
  it('are the three that the product owner chose', async () => {
    const start = { screenPriceCents: 900, storageGb: 20, aiRequests: 10, features: [] };
    expect(await planNamed('Start')).toMatchObject(start);
    const zaak = { screenPriceCents: 1500, storageGb: 100, aiRequests: 50, features: ZAAK };
    expect(await planNamed('Zaak')).toMatchObject(zaak);
    const keten = { screenPriceCents: 1200, storageGb: 500, aiRequests: 200, features: ZAAK };
    expect(await planNamed('Keten')).toMatchObject(keten);
  });

  it('hold features that exist, once', async () => {
    const save = (changes: object) =>
      admin.postOnce('/platform/plans', {
        ...{ name: `Plan ${randomUUID()}`, screenPriceCents: 1, storageGb: 1 },
        ...{ aiRequests: 0, features: [], ...changes },
      });
    await save({ features: ['everything'] }).expect(400);
    await save({ aiRequests: -1 }).expect(400);
    const plan = await bodyOf<Plan>(save({ features: ['ads', 'live', 'ads'] }).expect(201));
    expect(plan.features).toEqual(['live', 'ads']);
  });
});

describe('a customer', () => {
  it('can use everything without a subscription', async () => {
    const setup = await setUp();
    expect(await featuresOf(setup.owner)).toEqual(featureSchema.options);
    expect(await usable(setup)).toEqual(featureSchema.options);
  });

  it('can use what is in its plan, and the API says so', async () => {
    const setup = await setUp();
    await subscribe(setup.tenantId, await planNamed('Start'));
    expect(await featuresOf(setup.owner)).toEqual([]);
    expect(await usable(setup)).toEqual([]);
    await subscribe(setup.tenantId, await planNamed('Zaak'));
    expect(await featuresOf(setup.owner)).toEqual(ZAAK);
    expect(await usable(setup)).toEqual(ZAAK);
  });

  it('can get something extra, at once and only for itself', async () => {
    const [setup, other] = [await setUp(), await setUp()];
    const start = await planNamed('Start');
    await subscribe(setup.tenantId, start);
    await subscribe(other.tenantId, start);
    await give(setup.tenantId, ['interactive']).expect(204);
    expect(await usable(setup)).toEqual(['interactive']);
    expect(await usable(other)).toEqual([]);
    const { extraFeatures } = await bodyOf<CustomerBilling>(
      admin.get(`/platform/tenants/${setup.tenantId}/billing`).expect(200),
    );
    expect(extraFeatures).toEqual(['interactive']);
    await give(setup.tenantId, []).expect(204);
    expect(await featuresOf(setup.owner)).toEqual([]);
  });

  it('cannot give itself anything', async () => {
    const { owner, tenantId } = await createOwner(harness);
    await give(tenantId, ['ads'], owner).expect(403);
    await give(tenantId, ['ads'], await harness.staff('support_agent')).expect(403);
    await give(tenantId, ['everything']).expect(400);
    await give(randomUUID(), ['ads']).expect(404);
  });
});

describe('after a change to a smaller plan', () => {
  it('everything stays, and can be ended or deleted', async () => {
    const setup = await setUp();
    const { owner, tenantId, mediaId, playlist, takeover } = setup;
    const items = [{ mediaId, when: EVENING }];
    await owner.patch(`/playlists/${playlist}`, { items }).expect(200);
    await owner.patch(`/media/${mediaId}`, { when: EVENING }).expect(200);
    const { id } = await bodyOf<Schedule>(owner.post('/schedules', takeover).expect(201));
    const app = await harness.newApp(owner, {
      ...{ name: 'Radio', type: 'radio', settings: { url: 'https://radio.example/live' } },
    });
    await subscribe(tenantId, await planNamed('Start'));

    const kept = await bodyOf<PlaylistDetail>(owner.get(`/playlists/${playlist}`).expect(200));
    expect(kept.items).toMatchObject([{ when: EVENING }]);
    await owner.post(`/playlists/${playlist}/publish`).expect(200);
    await owner.patch(`/playlists/${playlist}`, { name: 'Middag' }).expect(200);
    await owner.patch(`/playlists/${playlist}`, { items: [{ mediaId }] }).expect(200);
    const cleared = await bodyOf<MediaDetail>(
      owner.patch(`/media/${mediaId}`, { when: null }).expect(200),
    );
    expect(cleared.when).toBeNull();

    const change = { name: 'Finale' };
    expect((await owner.patch(`/schedules/${id}`, change).expect(403)).body).toMatchObject(REFUSED);
    await owner.patch(`/schedules/${id}`, { enabled: false }).expect(200);
    await owner.delete(`/schedules/${id}`).expect(204);
    await owner.get(`/apps/${app}`).expect(200);
    await owner.delete(`/apps/${app}`).expect(204);
  });

  it('an assistant is refused, also with a key that it had', async () => {
    const { owner, tenantId } = await createOwner(harness);
    const { key, id } = await bodyOf<CreatedApiKey>(
      owner.post('/api-keys', { name: 'Hulp', access: 'operate', days: 30 }).expect(201),
    );
    const list = () =>
      request(harness.app.getHttpServer())
        .post('/api/v1/mcp')
        .set('Accept', 'application/json, text/event-stream')
        .set('Authorization', `Bearer ${key}`)
        .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    await list().expect(200);
    await subscribe(tenantId, await planNamed('Start'));
    expect((await list().expect(403)).body).toMatchObject(REFUSED);
    await owner.delete(`/api-keys/${id}`).expect(204);
  });
});

it('the plan decides how often a customer can ask the AI something', async () => {
  const { owner, tenantId } = await createOwner(harness);
  const status = () => bodyOf<AiStatus>(owner.get('/ai').expect(200));
  const ask = () =>
    owner.post('/ai/texts', { texts: ['Hallo'], task: { type: 'improve' }, maxLength: 100 });
  expect(await status()).toMatchObject({ available: true, monthlyLimit: 7 });
  const planWith = (aiRequests: number) =>
    bodyOf<Plan>(
      admin
        .postOnce('/platform/plans', {
          ...{ name: `Plan ${randomUUID()}`, screenPriceCents: 1, storageGb: 1 },
          ...{ aiRequests, features: [] },
        })
        .expect(201),
    );
  await subscribe(tenantId, await planWith(1));
  await ask().expect(200);
  expect((await ask().expect(429)).body).toMatchObject({ error: { code: 'AI_USED_UP' } });
  expect(await status()).toMatchObject({ available: true, usedThisMonth: 1, monthlyLimit: 1 });
  await subscribe(tenantId, await planWith(0));
  expect(await status()).toMatchObject({ available: false });
  expect((await ask()).status).toBeGreaterThanOrEqual(400);
});
