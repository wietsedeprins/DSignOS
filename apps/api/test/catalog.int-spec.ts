import { randomUUID } from 'node:crypto';
import type { AuditEntry, Catalog, ImportResult, MenuData, Page } from '@dsignos/contracts';
import { type AppFeedsReply, openFeeds, openManifest } from '@dsignos/player-protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOwner, Device, newPlayer, offerFor } from './support/device.js';
import { bodyOf, type Client, Harness, LOOK } from './support/harness.js';

let harness: Harness;
beforeAll(async () => {
  harness = await Harness.start();
});
afterAll(() => harness.stop());

const read = (client: Client) => bodyOf<Catalog>(client.get('/catalog').expect(200));
const add = async (client: Client, path: string, body: object) =>
  (await bodyOf<{ id: string }>(client.post(`/catalog/${path}`, body).expect(201))).id;
const category = (client: Client, name: string) => add(client, 'categories', { name });

const PILS = {
  ...{ name: 'Pils', description: 'Van het vat', allergens: ['gluten'] },
  prices: [
    { label: '25 cl', cents: 300 },
    { label: '50 cl', cents: 550 },
  ],
};
const HAPPY = {
  ...{ name: 'Happy hour', discount: { type: 'percent', percent: 20 }, enabled: true },
  ...{ weekdays: [5, 1, 5], startTime: '17:00', endTime: '19:00' },
  ...{ firstDate: null, lastDate: null, categoryIds: [], productIds: [] },
};
const menuApp = (...categoryIds: string[]) => ({
  ...{ name: 'Kaart', type: 'menu' },
  settings: {
    ...{ ...LOOK, title: '', categoryIds, columns: 2, soldOut: 'strike' },
    ...{ showDescriptions: true, showAllergens: true },
  },
});

describe('products', () => {
  it('are added, changed, moved and deleted, with a trace of the price', async () => {
    const { owner } = await createOwner(harness);
    const [beer, wine] = [await category(owner, 'Bier'), await category(owner, 'Wijn')];
    const id = await add(owner, 'products', { ...PILS, categoryId: beer });
    expect((await read(owner)).categories).toEqual([
      { id: beer, name: 'Bier', products: [{ id, ...PILS, soldOut: false, photo: null }] },
      { id: wine, name: 'Wijn', products: [] },
    ]);
    await owner.put(`/catalog/products/${id}/sold-out`, { soldOut: true }).expect(204);
    const prices = [{ label: '', cents: 320 }];
    const changed = { ...PILS, prices, allergens: null, categoryId: wine };
    await owner.put(`/catalog/products/${id}`, changed).expect(204);
    // Changing a price does not make it available again.
    expect((await read(owner)).categories).toMatchObject([
      { products: [] },
      { products: [{ id, prices, allergens: null, soldOut: true }] },
    ]);
    await owner.delete(`/catalog/products/${id}`).expect(204);
    await owner.delete(`/catalog/products/${id}`).expect(404);

    const audit = await bodyOf<Page<AuditEntry>>(owner.get('/audit-logs').expect(200));
    const trace = audit.items.filter(({ resourceId }) => resourceId === id);
    expect(trace.map(({ action }) => action)).toEqual([
      ...['product.deleted', 'product.updated', 'product.sold_out', 'product.created'],
    ]);
    expect(trace[1]?.metadata).toEqual({ pricesBefore: PILS.prices, pricesAfter: prices });
  });

  it('refuse a price without a label beside another, a negative one, and a name twice', async () => {
    const { owner } = await createOwner(harness);
    const categoryId = await category(owner, 'Bier');
    const save = (changes: object) =>
      owner.post('/catalog/products', { ...PILS, categoryId, ...changes });
    const [first] = PILS.prices;
    await save({ prices: [first, { label: '', cents: 1 }] }).expect(400);
    await save({ prices: [{ label: '', cents: -1 }] }).expect(400);
    await save({ prices: [{ label: '', cents: 1.5 }] }).expect(400);
    await save({ allergens: ['pepper'] }).expect(400);
    await save({ categoryId: randomUUID() }).expect(400);
    await save({}).expect(201);
    await save({ name: ' pILS ' }).expect(409);
    await owner.post('/catalog/categories', { name: 'BIER' }).expect(409);
  });

  it('get another order, unless the list has changed in the meantime', async () => {
    const { owner } = await createOwner(harness);
    const [a, b] = [await category(owner, 'A'), await category(owner, 'B')];
    const x = await add(owner, 'products', { ...PILS, name: 'X', categoryId: a });
    const y = await add(owner, 'products', { ...PILS, name: 'Y', categoryId: a });
    await owner.put('/catalog/order', { ids: [b, a] }).expect(204);
    await owner.put(`/catalog/categories/${a}/order`, { ids: [y, x] }).expect(204);
    const { categories } = await read(owner);
    expect(categories.map(({ id }) => id)).toEqual([b, a]);
    expect(categories[1]?.products.map(({ id }) => id)).toEqual([y, x]);
    await owner.put('/catalog/order', { ids: [a] }).expect(409);
    await owner.put('/catalog/order', { ids: [a, a] }).expect(400);
    await owner.put(`/catalog/categories/${b}/order`, { ids: [x] }).expect(409);
  });

  it('keep their category from being deleted, and so does a menu', async () => {
    const { owner } = await createOwner(harness);
    const id = await category(owner, 'Bier');
    const other = await category(owner, 'Wijn');
    const product = await add(owner, 'products', { ...PILS, categoryId: id });
    const app = await harness.newApp(owner, menuApp(other, id));
    const remove = () => owner.delete(`/catalog/categories/${id}`);
    await remove().expect(409);
    await owner.delete(`/catalog/products/${product}`).expect(204);
    await remove().expect(409);
    await owner.put(`/apps/${app}`, menuApp(other)).expect(200);
    // Screens still show it.
    await remove().expect(409);
    await owner.post(`/apps/${app}/publish`).expect(200);
    await remove().expect(204);
    await owner.put(`/apps/${app}`, menuApp(id)).expect(400);
    await owner.post('/apps', menuApp()).expect(400);
  });

  it('are limited in number', async () => {
    const { tenantId, owner } = await createOwner(harness);
    const categoryId = await category(owner, 'Bier');
    await harness.db.product.createMany({
      data: Array.from({ length: 499 }, (_, position) => ({
        ...{ tenantId, categoryId, position, name: `${position}`, nameKey: `${position}` },
        prices: [],
      })),
    });
    const rows = ['X', 'Y'].map((name) => ({ category: 'Bier', name }));
    await owner.post('/catalog/import', { rows }).expect(409);
    expect((await read(owner)).categories[0]?.products).toHaveLength(499);
    const answers = await Promise.all(
      rows.map(({ name }) => owner.post('/catalog/products', { ...PILS, name, categoryId })),
    );
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
  });

  it.each([
    ['editor', 200, true],
    ['viewer', 200, false],
    ['advertiser', 403, false],
  ] as const)('are open to %s as the role says', async (role, canRead, manage) => {
    const { tenantId, owner } = await createOwner(harness);
    const categoryId = await category(owner, 'Bier');
    const id = await add(owner, 'products', { ...PILS, categoryId });
    const client = await harness.member(tenantId, role);
    await client.get('/catalog').expect(canRead);
    const path = `/catalog/products/${id}/sold-out`;
    await client.put(path, { soldOut: true }).expect(manage ? 204 : 403);
    const rows = [{ category: 'Bier', name: 'Tripel' }];
    await client.post('/catalog/import', { rows }).expect(manage ? 200 : 403);
  });
});

describe('an import', () => {
  const load = (client: Client, rows: object[]) =>
    bodyOf<ImportResult>(client.post('/catalog/import', { rows }).expect(200));

  it('adds what is new, changes what is there, and leaves the rest alone', async () => {
    const { owner } = await createOwner(harness);
    const beer = await category(owner, 'Bier');
    const pils = await add(owner, 'products', { ...PILS, categoryId: beer });
    const old = await add(owner, 'products', { ...PILS, name: 'Kriek', categoryId: beer });
    const prices = [{ label: '', cents: 350 }];
    const rows = [
      { category: 'bier', name: 'pils', prices },
      { category: 'Soep', name: 'Tomaat', prices, allergens: [], soldOut: true },
      { category: 'Soep', name: 'Pompoen' },
    ];
    expect(await load(owner, rows)).toEqual({ created: 2, updated: 1, unchanged: 0 });
    const { categories } = await read(owner);
    expect(categories).toMatchObject([
      {
        id: beer,
        name: 'Bier',
        // What the file leaves out stays as it was.
        products: [
          { ...PILS, id: pils, name: 'pils', prices },
          { ...PILS, id: old, name: 'Kriek' },
        ],
      },
      {
        name: 'Soep',
        products: [
          { name: 'Tomaat', description: '', prices, allergens: [], soldOut: true },
          { name: 'Pompoen', prices: [], allergens: null, soldOut: false },
        ],
      },
    ]);
    expect(await load(owner, rows)).toEqual({ created: 0, updated: 0, unchanged: 3 });
  });

  it('saves nothing when one row is wrong', async () => {
    const { owner } = await createOwner(harness);
    const good = { category: 'Bier', name: 'Pils' };
    const wrong = [
      { category: 'Bier', name: '' },
      { ...good, name: 'PILS' },
      { ...good, price: 3 },
    ];
    for (const row of wrong) {
      await owner.post('/catalog/import', { rows: [good, row] }).expect(400);
    }
    expect((await read(owner)).categories).toEqual([]);
  });
});

describe('promotions', () => {
  it('are saved with their products and hours, and lose what is deleted', async () => {
    const { owner } = await createOwner(harness);
    const categoryId = await category(owner, 'Bier');
    const product = await add(owner, 'products', { ...PILS, categoryId });
    const save = { ...HAPPY, categoryIds: [categoryId], productIds: [product] };
    const id = await add(owner, 'promotions', save);
    const saved = { ...save, id, weekdays: [1, 5] };
    expect((await read(owner)).promotions).toEqual([saved]);
    const dates = { firstDate: '2027-01-01', lastDate: '2027-01-31' };
    await owner.put(`/catalog/promotions/${id}`, { ...save, ...dates }).expect(204);
    await owner.delete(`/catalog/products/${product}`).expect(204);
    expect((await read(owner)).promotions).toEqual([{ ...saved, ...dates, productIds: [] }]);
    await owner.delete(`/catalog/promotions/${id}`).expect(204);
    expect((await read(owner)).promotions).toEqual([]);
  });

  it('refuse what cannot be', async () => {
    const { owner } = await createOwner(harness);
    const categoryIds = [await category(owner, 'Bier')];
    const save = (changes: object) =>
      owner.post('/catalog/promotions', { ...HAPPY, categoryIds, ...changes }).expect(400);
    await save({ categoryIds: [] });
    await save({ categoryIds: [randomUUID()] });
    await save({ productIds: [randomUUID()] });
    await save({ discount: { type: 'percent', percent: 101 } });
    await save({ startTime: '25:00' });
    await save({ weekdays: [] });
    await save({ firstDate: '2027-02-01', lastDate: '2027-01-01' });
    // Nothing is left of an attempt that failed halfway.
    expect((await read(owner)).promotions).toEqual([]);
  });
});

describe('publishing the products', () => {
  const state = async (client: Client) => {
    const { published, hasChanges } = await read(client);
    return [published?.version ?? null, hasChanges];
  };
  const publish = (client: Client) => client.post('/catalog/publish').expect(204);

  it('is needed for every change, except for what is sold out', async () => {
    const { owner } = await createOwner(harness);
    expect(await state(owner)).toEqual([null, false]);
    await publish(owner);
    expect(await state(owner)).toEqual([null, false]);

    const beer = await category(owner, 'Bier');
    const id = await add(owner, 'products', { ...PILS, categoryId: beer });
    const other = await add(owner, 'products', { ...PILS, name: 'Kriek', categoryId: beer });
    const offer = { ...HAPPY, productIds: [other, id] };
    const promotion = await add(owner, 'promotions', offer);
    expect(await state(owner)).toEqual([null, true]);
    await publish(owner);
    await publish(owner);
    expect(await state(owner)).toEqual([1, false]);

    await owner.put(`/catalog/products/${id}/sold-out`, { soldOut: true }).expect(204);
    // Saved again without a change.
    await owner.put(`/catalog/promotions/${promotion}`, offer).expect(204);
    await owner.put(`/catalog/products/${id}`, { ...PILS, categoryId: beer }).expect(204);
    expect(await state(owner)).toEqual([1, false]);

    await owner.delete(`/catalog/products/${id}`).expect(204);
    expect(await state(owner)).toEqual([1, true]);
    const stored = await harness.db.publishedCatalog.findFirstOrThrow({
      where: { content: { path: ['categories', '0', 'id'], equals: beer } },
    });
    // It is still on the screens, and still sold out.
    expect(stored.content).toMatchObject({
      categories: [{ products: [{ name: 'Pils', soldOut: true }, { name: 'Kriek' }] }],
    });
    await publish(owner);
    expect(await state(owner)).toEqual([2, false]);
  });

  it('comes before publishing a menu with a new category', async () => {
    const { owner } = await createOwner(harness);
    const beer = await category(owner, 'Bier');
    const { id } = await bodyOf<{ id: string }>(owner.post('/apps', menuApp(beer)).expect(201));
    const refused = await owner.post(`/apps/${id}/publish`).expect(409);
    expect(refused.body).toMatchObject({ error: { code: 'PRODUCTS_NOT_PUBLISHED' } });
    await publish(owner);
    await owner.post(`/apps/${id}/publish`).expect(200);
  });

  it.each([
    ['editor', 204],
    ['viewer', 403],
  ] as const)('is for an %s as the role says', async (role, status) => {
    const { tenantId } = await createOwner(harness);
    const client = await harness.member(tenantId, role);
    await client.post('/catalog/publish').expect(status);
  });
});

describe('a screen with a menu', () => {
  it('gets the products apart from the manifest, also on an earlier version', async () => {
    const { owner } = await createOwner(harness);
    const beer = await category(owner, 'Bier');
    await category(owner, 'Geheim');
    const id = await add(owner, 'products', { ...PILS, categoryId: beer });
    await add(owner, 'promotions', { ...HAPPY, productIds: [id] });
    await add(owner, 'promotions', { ...HAPPY, name: 'Uit', enabled: false, productIds: [id] });
    const appId = await harness.newApp(owner, menuApp(beer));

    const player = await newPlayer(owner);
    const { code, credential, manifestKey } = await offerFor(harness);
    await owner.post(`/players/${player.id}/pair`, { code }).expect(200);
    const device = new Device(harness, credential);
    const version = async () => {
      const reply = await device.call('get', '/manifest').expect(200);
      return openManifest((reply.body as { manifest: never }).manifest, manifestKey).version;
    };
    const ask = (have = '') =>
      bodyOf<AppFeedsReply>(device.call('get', `/app-data${have && `?have=${have}`}`).expect(200));
    const playlist = await bodyOf<{ id: string }>(
      owner.post('/playlists', { name: 'P' }).expect(201),
    );
    await owner.patch(`/playlists/${playlist.id}`, { items: [{ appId }] }).expect(200);
    await owner.post(`/playlists/${playlist.id}/publish`).expect(200);
    const content = { type: 'playlist', id: playlist.id };
    await owner.put('/default-content', { scope: { type: 'tenant' }, content }).expect(200);

    const first = await version();
    const { feeds } = await ask();
    if (!feeds) throw new Error('No data');
    // Players before 0.10 read `apps` and nothing else.
    expect(JSON.parse(feeds.payload)).toMatchObject({ apps: {}, more: { [appId]: {} } });
    expect(feeds.payload).not.toContain('Geheim');
    const opened = openFeeds(feeds, manifestKey);
    const data = opened.apps[appId] as MenuData;
    expect(data).toMatchObject({
      type: 'menu',
      categories: [{ name: 'Bier', products: [{ name: 'Pils', soldOut: false, promotions: [0] }] }],
      promotions: [{ name: 'Happy hour', startTime: '17:00' }],
    });
    expect((await ask(opened.digest)).feeds).toBeNull();

    // A new price waits for publishing. What is sold out does not, and takes nothing along.
    const prices = [{ label: '', cents: 999 }];
    await owner.put(`/catalog/products/${id}`, { ...PILS, prices, categoryId: beer }).expect(204);
    expect((await ask(opened.digest)).feeds).toBeNull();
    await owner.put(`/catalog/products/${id}/sold-out`, { soldOut: true }).expect(204);
    const next = await ask(opened.digest);
    expect(next.feeds?.payload).toContain('"soldOut":true');
    expect(next.feeds?.payload).not.toContain('999');
    await owner.post('/catalog/publish').expect(204);
    expect((await ask()).feeds?.payload).toContain('999');
    expect(await version()).toBe(first);

    // Going back to an earlier version must not bring back old prices.
    await owner.put(`/apps/${appId}`, { ...menuApp(beer), name: 'X' }).expect(200);
    await owner.post(`/players/${player.id}/rollback`, { version: first }).expect(204);
    await version();
    expect((await ask()).feeds?.payload).toContain('"soldOut":true');
  });
});
