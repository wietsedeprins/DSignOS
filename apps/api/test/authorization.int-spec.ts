import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type {
  AdPlacement,
  Advertiser,
  CampaignDetail,
  Location,
  Playlist,
  ScreenGroup,
} from '@dsignos/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newPlayer, offerFor, pairDevice } from './support/device.js';
import { type Account, bodyOf, type Client, Harness, LOOK } from './support/harness.js';

/**
 * Goes through every route in the OpenAPI description, so that a new route is tested without anybody
 * thinking of it. A route with an id that is not in `ids` below, or a body that is not in `bodies`,
 * makes this fail until it is added.
 */
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
interface Operation {
  parameters?: { name: string }[];
  requestBody?: object;
}
const { paths } = JSON.parse(readFileSync(new URL('../openapi.json', import.meta.url), 'utf8')) as {
  paths: Record<string, Partial<Record<Method, Operation>>>;
};

const routes = Object.entries(paths).flatMap(([path, methods]) =>
  Object.entries(methods).map(([method, operation]) => ({
    method: method as Method,
    path: path.replace('/api/v1', ''),
    name: `${method} ${path.replace('/api/v1', '')}`,
    hasBody: operation.requestBody !== undefined,
    ofTenant: operation.parameters?.some(({ name }) => name === 'X-Tenant-Id') ?? false,
  })),
);
const tenantRoutes = routes.filter(({ ofTenant }) => ofTenant);
const platformRoutes = routes.filter(({ path }) => path.startsWith('/platform/'));
const withId = tenantRoutes.filter(({ path }) => path.includes('{'));

type Person = Client & { account: Account };
const DAY = 24 * 60 * 60_000;
const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

const AGENDA = {
  ...{ name: 'Agenda', type: 'agenda', source: { url: 'https://calendar.example/secret.ics' } },
  settings: { ...LOOK, title: '', days: 7, maxEvents: 5, showLocation: true },
};

const WALL = { mode: 'wall', columns: 2, rows: 1, pictureWidthMm: 1000, gapMm: 10 };

/** A customer that has one of everything. */
async function furnished(harness: Harness) {
  const tenantId = await harness.createTenant();
  const owner = await harness.member(tenantId, 'owner');
  const make = async <T extends { id: string }>(path: string, body: object) =>
    bodyOf<T>(owner.post(path, body).expect(201));
  const colleague = await harness.member(tenantId, 'viewer');
  const location = await make<Location>('/locations', { name: 'L' });
  const group = await make<ScreenGroup>('/screen-groups', { name: 'G' });
  const player = await newPlayer(owner, { screenGroupId: group.id });
  await pairDevice(harness, owner, player.id);
  const mediaId = await harness.readyMedia(tenantId);
  const sha256 = mediaId.replaceAll('-', '').repeat(2);
  await harness.db.mediaFile.create({
    data: {
      ...{ tenantId, assetId: mediaId, kind: 'original', objectKey: randomUUID(), sha256 },
      ...{ mimeType: 'image/png', sizeBytes: 100, width: 1920, height: 1080 },
    },
  });
  const folder = await make('/media-folders', { name: 'F', parentId: null });
  const fontId = await harness.readyMedia(tenantId, {
    mimeType: 'font/woff2',
    width: 0,
    height: 0,
  });
  const appId = await harness.newApp(owner, AGENDA);
  const category = await make('/catalog/categories', { name: 'K' });
  const dish = { categoryId: category.id, name: 'D', description: '', prices: [], allergens: null };
  const product = await make('/catalog/products', dish);
  const offer = {
    ...{ name: 'H', discount: { type: 'none' }, weekdays: [1], startTime: '17:00' },
    ...{ endTime: '19:00', firstDate: null, lastDate: null, enabled: true },
    ...{ categoryIds: [category.id], productIds: [] },
  };
  const promotion = await make('/catalog/promotions', offer);
  const playlist = await make<Playlist>('/playlists', { name: 'P' });
  await owner.patch(`/playlists/${playlist.id}`, { items: [{ mediaId }] }).expect(200);
  await owner.post(`/playlists/${playlist.id}/publish`).expect(200);
  const layout = await make('/layouts', { name: 'I', width: 1920, height: 1080 });
  const schedule = {
    ...{ name: 'S', content: { type: 'playlist', id: playlist.id }, timezone: 'Europe/Brussels' },
    ...{ start: `${day(1)}T10:00`, end: `${day(1)}T12:00` },
    targets: [{ type: 'player', id: player.id }],
  };
  const planned = await make('/schedules', schedule);
  const trigger = {
    ...{ name: 'T', input: { type: 'pin', pin: 17 }, seconds: 30, enabled: true },
    ...{ content: schedule.content, targets: schedule.targets },
  };
  const button = await make('/triggers', trigger);
  const moment = {
    ...{ name: 'M', action: { type: 'volume', volume: 40 }, enabled: true },
    when: {
      ...{ weekdays: [5], startTime: '20:00', endTime: '23:00', firstDate: null, lastDate: null },
    },
    targets: schedule.targets,
  };
  const louder = await make('/moments', moment);
  const placement = await make<AdPlacement>('/ad-placements', {
    ...{ name: 'R', orientation: 'landscape', durationMs: 10_000 },
  });
  const advertiser = await make<Advertiser>('/advertisers', { name: 'A' });
  const campaign = await make<CampaignDetail>('/ad-campaigns', {
    ...{ name: 'C', advertiserId: advertiser.id },
  });
  await owner.post(`/ad-campaigns/${campaign.id}/creatives`, { mediaId }).expect(201);
  const booking = {
    ...{ placementId: placement.id, targets: [{ type: 'player', id: player.id }] },
    ...{ timezone: 'Europe/Brussels', firstDate: day(1), lastDate: day(9) },
    ...{ weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '00:00', endTime: '00:00' },
  };
  const { creatives, bookings } = await bodyOf<CampaignDetail>(
    owner.post(`/ad-campaigns/${campaign.id}/bookings`, booking).expect(201),
  );
  const invoice = await harness.db.invoice.create({
    data: {
      ...{ tenantId, month: new Date('2026-01-01'), status: 'paid', provider: 'mollie' },
      ...{ providerId: randomUUID(), sendingAt: new Date(), recipient: {} },
      ...{ subtotalCents: 1, vatCents: 0, totalCents: 1 },
    },
  });
  const key = await make('/api-keys', { name: 'K', access: 'operate', days: 30 });
  /** The id in an address, by what comes before it. */
  const ids: Record<string, string | undefined> = {
    members: colleague.account.id,
    locations: location.id,
    'screen-groups': group.id,
    players: player.id,
    media: mediaId,
    'media-folders': folder.id,
    apps: appId,
    categories: category.id,
    products: product.id,
    promotions: promotion.id,
    playlists: playlist.id,
    layouts: layout.id,
    schedules: planned.id,
    triggers: button.id,
    moments: louder.id,
    'ad-placements': placement.id,
    advertisers: advertiser.id,
    'ad-campaigns': campaign.id,
    creatives: creatives[0]?.id,
    bookings: bookings[0]?.id,
    invoices: invoice.id,
    'api-keys': key.id,
  };
  return {
    tenantId,
    owner,
    ids,
    schedule,
    trigger,
    moment,
    booking,
    dish,
    offer,
    mediaId,
    fontId,
    advertiserId: advertiser.id,
  };
}

type Customer = Awaited<ReturnType<typeof furnished>>;

const pathFor = (path: string, { ids }: Customer): string =>
  path.replace(/([\w-]+)\/\{\w+\}/g, (_match, kind: string) => {
    const id = ids[kind];
    if (!id) throw new Error(`Add an id for ${kind} to this test`);
    return `${kind}/${id}`;
  });

let harness: Harness;
let victim: Customer;
let attacker: Customer;
let bodies: Record<string, object>;
beforeAll(async () => {
  harness = await Harness.start();
  [victim, attacker] = [await furnished(harness), await furnished(harness)];
  const { code } = await offerFor(harness);
  // Valid, and with ids of the attacker, so that only the id in the address is wrong.
  const { booking, schedule, trigger, moment, dish, offer, mediaId } = attacker;
  bodies = {
    'patch /members/{userId}': { role: 'admin' },
    'patch /locations/{id}': { name: 'X' },
    'patch /screen-groups/{id}': { name: 'X' },
    'post /screen-groups/{id}/commands': { type: 'refresh' },
    'patch /players/{id}': { name: 'X' },
    'post /players/{id}/rollback': { version: 1 },
    'post /players/{id}/pair': { code },
    'post /players/{id}/commands': { type: 'reboot' },
    'patch /media/{id}': { name: 'X' },
    'put /media-folders/{id}': { name: 'X', parentId: null },
    'put /apps/{id}': AGENDA,
    'put /catalog/categories/{id}': { name: 'X' },
    'put /catalog/categories/{id}/order': { ids: [] },
    'put /catalog/products/{id}': dish,
    'put /catalog/products/{id}/sold-out': { soldOut: true },
    'put /catalog/promotions/{id}': offer,
    'patch /playlists/{id}': { name: 'X', items: [{ mediaId }] },
    'patch /layouts/{id}': { name: 'X' },
    'post /layouts/{id}/copy': { name: 'X' },
    'patch /schedules/{id}': schedule,
    'put /triggers/{id}': trigger,
    'put /moments/{id}': moment,
    'patch /ad-placements/{id}': { name: 'X' },
    'patch /advertisers/{id}': { name: 'X' },
    'put /advertisers/{id}/status': { status: 'approved' },
    'patch /ad-campaigns/{id}': { name: 'X' },
    'post /ad-campaigns/{id}/steps': { step: 'submit' },
    'post /ad-campaigns/{id}/creatives': { mediaId },
    'put /ad-campaigns/{id}/creatives/{creativeId}/status': { status: 'approved' },
    'post /ad-campaigns/{id}/bookings': booking,
    'put /ad-campaigns/{id}/bookings/{bookingId}': booking,
  };
});
afterAll(() => harness.stop());

/** Queries that a route needs before it looks at the id. */
const query = (path: string) =>
  path.endsWith('/program') ? `?from=${day(1)}T00:00:00Z&to=${day(2)}T00:00:00Z` : '';

const send = (
  client: Client,
  { method, path }: (typeof routes)[number],
  url: string,
  body?: object,
) => (body ? client[method as 'post'](url + query(path), body) : client[method](url + query(path)));

/** Everything that the victim can read, to see afterwards that nothing changed. */
async function readable({ owner, ids }: Customer): Promise<Record<string, unknown>> {
  const found: Record<string, unknown> = {};
  for (const route of tenantRoutes) {
    if (route.method !== 'get' || route.name.includes('/audit-logs')) continue;
    if (/links|calendar|reports|measurements|photos/.test(route.path)) continue;
    const answer = await send(owner, route, pathFor(route.path, { ids } as Customer));
    expect([route.name, answer.status]).toEqual([route.name, 200]);
    // Signed addresses, and the time that everything was looked at, differ every time.
    found[route.name] = JSON.parse(JSON.stringify(answer.body).replace(/https?:[^"]+/g, 'url'));
  }
  return found;
}

describe('every route', () => {
  it('is covered by this test', () => {
    expect(tenantRoutes.length).toBeGreaterThan(80);
    expect(platformRoutes.length).toBeGreaterThan(15);
    const missing = withId.filter(({ name, hasBody }) => hasBody && !(name in bodies));
    expect(missing.map(({ name }) => name)).toEqual([]);
  });

  it('refuses a request without a login', async () => {
    const wrong: unknown[] = [];
    for (const route of [...tenantRoutes, ...platformRoutes]) {
      const url = route.path.replace(/\{\w+\}/g, randomUUID());
      const { status } = await send(harness.client().inTenant(victim.tenantId), route, url);
      if (status !== 401) wrong.push([route.name, status]);
    }
    expect(wrong).toEqual([]);
  });

  it('of the platform refuses the owner of a customer', async () => {
    const wrong: unknown[] = [];
    for (const route of platformRoutes) {
      const url = route.path.replace(/\{\w+\}/g, victim.tenantId);
      const { status } = await send(attacker.owner, route, url);
      if (status !== 403) wrong.push([route.name, status]);
    }
    expect(wrong).toEqual([]);
  });
});

describe('the owner of another customer', () => {
  let before: Record<string, unknown>;
  beforeAll(async () => {
    before = await readable(victim);
  });

  it('cannot enter with the id of the customer', async () => {
    const inside = attacker.owner.inTenant(victim.tenantId);
    const wrong: unknown[] = [];
    for (const route of tenantRoutes) {
      const { status } = await send(inside, route, pathFor(route.path, victim), bodies[route.name]);
      if (status !== 403) wrong.push([route.name, status]);
    }
    expect(wrong).toEqual([]);
  });

  it('cannot reach anything by its id from the own organisation', async () => {
    const wrong: unknown[] = [];
    for (const route of withId) {
      const url = pathFor(route.path, victim);
      const { status } = await send(attacker.owner, route, url, bodies[route.name]);
      if (status !== 404) wrong.push([route.name, status]);
    }
    expect(wrong).toEqual([]);
  });

  it('cannot reach a part of a campaign through an own campaign', async () => {
    const own = attacker.ids['ad-campaigns'];
    const { creatives, bookings } = victim.ids;
    const { owner, booking } = attacker;
    await owner.delete(`/ad-campaigns/${own}/creatives/${creatives}`).expect(404);
    await owner.delete(`/ad-campaigns/${own}/bookings/${bookings}`).expect(404);
    await owner.put(`/ad-campaigns/${own}/bookings/${bookings}`, booking).expect(404);
  });

  it('cannot use anything of the customer in something new', async () => {
    const { owner, schedule, trigger, moment, dish, booking, ids } = attacker;
    const theirs = victim.ids;
    const zone = { name: 'Z', x: 0, y: 0, width: 100, height: 100, fit: 'cover' };
    const canvas = { name: 'X', width: 1920, height: 1080 };
    const foreignMedia = { type: 'media', id: victim.mediaId };
    const foreignText = {
      ...{ type: 'text', text: 'X', font: victim.fontId, size: 40, bold: false, italic: false },
      ...{ color: '#000000', background: null, align: 'left', vertical: 'top' },
    };
    const brand = { colors: [], logoId: null, headingFont: 'inter', bodyFont: 'inter' };
    const upload = { name: 'X', mimeType: 'image/png', sizeBytes: 1 };
    const attempts: [Method, string, object][] = [
      ['post', '/players', { name: 'X', locationId: theirs.locations }],
      ['post', '/players', { name: 'X', screenGroupId: theirs['screen-groups'] }],
      ['patch', `/playlists/${ids.playlists}`, { items: [{ mediaId: victim.mediaId }] }],
      [
        'patch',
        `/playlists/${ids.playlists}`,
        { items: [{ placementId: theirs['ad-placements'] }] },
      ],
      ['patch', `/playlists/${ids.playlists}`, { items: [{ appId: theirs.apps }] }],
      [
        'patch',
        `/layouts/${ids.layouts}`,
        { zones: [{ ...zone, content: { type: 'app', id: theirs.apps } }] },
      ],
      [
        'patch',
        `/layouts/${ids.layouts}`,
        { zones: [{ ...zone, content: { type: 'playlist', id: theirs.playlists } }] },
      ],
      ['post', '/layouts', { ...canvas, zones: [{ ...zone, content: foreignText }] }],
      ['post', '/layouts', { ...canvas, zones: [{ ...zone, content: foreignMedia }] }],
      ...(['playlist', 'layout'] as const).map((type): [Method, string, object] => [
        ...(['patch', `/layouts/${ids.layouts}`] as const),
        {
          zones: [
            {
              ...{ ...zone, content: null },
              action: { type: 'show', content: { type, id: theirs[`${type}s`] } },
            },
          ],
        },
      ]),
      ['post', '/triggers', { ...trigger, content: { type: 'playlist', id: theirs.playlists } }],
      ['post', '/triggers', { ...trigger, targets: [{ type: 'player', id: theirs.players }] }],
      ['post', '/moments', { ...moment, targets: [{ type: 'player', id: theirs.players }] }],
      [
        'put',
        `/moments/${ids.moments}`,
        { ...moment, targets: [{ type: 'screen_group', id: theirs['screen-groups'] }] },
      ],
      ['put', `/catalog/products/${ids.products}`, { ...dish, photoId: victim.mediaId }],
      [
        'patch',
        `/screen-groups/${ids['screen-groups']}`,
        { sync: { ...WALL, places: [{ playerId: theirs.players, column: 0, row: 0 }] } },
      ],
      [
        'post',
        '/apps',
        {
          ...{ name: 'X', type: 'album' },
          settings: { ...LOOK, mediaIds: [victim.mediaId], autoSeconds: 0 },
        },
      ],
      ['put', '/brand', { ...brand, logoId: victim.mediaId }],
      ['put', '/brand', { ...brand, headingFont: victim.fontId }],
      ['post', '/media-folders', { name: 'X', parentId: theirs['media-folders'] }],
      ['post', '/media/move', { ids: [attacker.mediaId], folderId: theirs['media-folders'] }],
      ['post', '/media', { ...upload, folderId: theirs['media-folders'] }],
      ['post', '/schedules', { ...schedule, content: { type: 'playlist', id: theirs.playlists } }],
      ['post', '/schedules', { ...schedule, targets: [{ type: 'player', id: theirs.players }] }],
      [
        'post',
        '/schedules',
        { ...schedule, targets: [{ type: 'screen_group', id: theirs['screen-groups'] }] },
      ],
      ['post', '/ad-campaigns', { name: 'X', advertiserId: victim.advertiserId }],
      ['post', `/ad-campaigns/${ids['ad-campaigns']}/creatives`, { mediaId: victim.mediaId }],
      [
        'post',
        `/ad-campaigns/${ids['ad-campaigns']}/bookings`,
        { ...booking, placementId: theirs['ad-placements'] },
      ],
      [
        'post',
        `/ad-campaigns/${ids['ad-campaigns']}/bookings`,
        { ...booking, targets: [{ type: 'player', id: theirs.players }] },
      ],
    ];
    const answers: [string, number][] = [];
    for (const [method, url, body] of attempts) {
      const { status } = await owner[method as 'post'](url, body);
      answers.push([JSON.stringify(body), status]);
    }
    expect(answers.filter(([, status]) => status < 400 || status >= 500)).toEqual([]);
  });

  it('changed nothing', async () => {
    expect(await readable(victim)).toEqual(before);
  });
});

describe('staff without support mode', () => {
  it('cannot enter a customer, not even as platform admin', async () => {
    const wrong: unknown[] = [];
    for (const role of ['platform_admin', 'support_agent'] as const) {
      const person: Person = await harness.staff(role);
      const inside = person.inTenant(victim.tenantId);
      for (const route of tenantRoutes) {
        const url = pathFor(route.path, victim);
        const { status } = await send(inside, route, url, bodies[route.name]);
        if (status !== 403) wrong.push([role, route.name, status]);
      }
    }
    expect(wrong).toEqual([]);
  });
});
