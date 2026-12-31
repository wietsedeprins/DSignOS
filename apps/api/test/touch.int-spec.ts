import { randomUUID } from 'node:crypto';
import type {
  Catalog,
  Layout,
  LayoutDetail,
  Page,
  Player,
  Playlist,
  ScreenGroup,
  Trigger,
  Usage,
} from '@dsignos/contracts';
import { type AppFeedsReply, openFeeds, openManifest } from '@dsignos/player-protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOwner, Device, newPlayer, offerFor } from './support/device.js';
import { bodyOf, type Client, Harness, LOOK } from './support/harness.js';

let harness: Harness;
beforeAll(async () => {
  harness = await Harness.start();
});
afterAll(() => harness.stop());

const ZONE = { name: 'Knop', x: 0, y: 0, width: 960, height: 1080, fit: 'cover' };
const show = (type: 'playlist' | 'layout', id: string) => ({
  ...{ type: 'show', content: { type, id } },
});

const newLayout = async (client: Client, name = 'Start') =>
  (await bodyOf<Layout>(client.post('/layouts', { name, width: 1920, height: 1080 }).expect(201)))
    .id;
const save = (client: Client, id: string, changes: object) =>
  bodyOf<LayoutDetail>(client.patch(`/layouts/${id}`, changes).expect(200));
const publish = (client: Client, path: string) =>
  bodyOf<LayoutDetail>(client.post(`${path}/publish`).expect(200));

async function newPlaylist(client: Client, items: object[], name = 'Film'): Promise<string> {
  const { id } = await bodyOf<Playlist>(client.post('/playlists', { name }).expect(201));
  await client.patch(`/playlists/${id}`, { items }).expect(200);
  await publish(client, `/playlists/${id}`);
  return id;
}

const setDefault = (client: Client, type: 'playlist' | 'layout', id: string) =>
  client.put('/default-content', { scope: { type: 'tenant' }, content: { type, id } }).expect(200);

/** A customer with one screen in a group, and what its device receives. */
async function withScreen() {
  const { tenantId, owner } = await createOwner(harness);
  const group = await bodyOf<ScreenGroup>(owner.post('/screen-groups', { name: 'Wand' }));
  const player = await newPlayer(owner, { screenGroupId: group.id });
  const { code, credential, manifestKey } = await offerFor(harness);
  await owner.post(`/players/${player.id}/pair`, { code }).expect(200);
  const device = new Device(harness, credential);
  const manifest = async () => {
    const reply = await device.call('get', '/manifest').expect(200);
    return openManifest((reply.body as { manifest: never }).manifest, manifestKey);
  };
  const appData = async () => {
    const { feeds } = await bodyOf<AppFeedsReply>(device.call('get', '/app-data').expect(200));
    return feeds ? openFeeds(feeds, manifestKey).apps : {};
  };
  const image = await harness.readyMedia(tenantId);
  return { tenantId, owner, group, player, device, manifest, appData, image };
}

describe('a layout to touch', () => {
  it('opens other content, which then reaches the screen and cannot be deleted', async () => {
    const { owner, manifest, image } = await withScreen();
    const film = await newPlaylist(owner, [{ mediaId: image }]);
    const [start, rooms] = [await newLayout(owner), await newLayout(owner, 'Kamers')];
    const content = { type: 'media', id: image };
    const saved = await save(owner, start, {
      idleSeconds: 90,
      zones: [
        { ...ZONE, content, action: show('playlist', film) },
        { ...ZONE, content, action: show('layout', rooms) },
        { ...ZONE, content },
      ],
    });
    expect(saved.idleSeconds).toBe(90);
    const target = (type: string, id: string, name: string, isPublished: boolean) => ({
      ...{ type: 'show', content: { type, id, name, isPublished } },
    });
    expect(saved.zones.map(({ action }) => action)).toEqual([
      ...[target('playlist', film, 'Film', true), target('layout', rooms, 'Kamers', false), null],
    ]);
    // They open each other, so one of them must be published first.
    await publish(owner, `/layouts/${start}`);
    await setDefault(owner, 'layout', start);
    const before = await manifest();
    expect(Object.keys(before.playlists)).toEqual([film]);
    expect(Object.keys(before.layouts)).toEqual([start]);

    await save(owner, rooms, {
      zones: [
        { ...ZONE, content, action: { type: 'back' } },
        { ...ZONE, content, action: show('layout', start) },
        { ...ZONE, content, action: { type: 'home' } },
      ],
    });
    await publish(owner, `/layouts/${rooms}`);
    const after = await manifest();
    expect(Object.keys(after.layouts).sort()).toEqual([start, rooms].sort());
    expect(after.layouts[start]?.idleSeconds).toBe(90);
    expect(after.layouts[rooms]?.zones.map(({ action }) => action?.type)).toEqual([
      ...['back', 'show', 'home'],
    ]);

    await owner.delete(`/playlists/${film}`).expect(409);
    const { usedIn } = await bodyOf<{ usedIn: Usage[] }>(owner.get(`/layouts/${rooms}`));
    expect(usedIn).toEqual([{ type: 'layout', id: start, name: 'Start' }]);
    // A copy has the same buttons.
    const copy = await bodyOf<Layout>(owner.post(`/layouts/${rooms}/copy`, { name: 'B' }));
    const copied = await bodyOf<LayoutDetail>(owner.get(`/layouts/${copy.id}`).expect(200));
    expect(copied.zones.map(({ action }) => action?.type)).toEqual(['back', 'show', 'home']);
  });

  it('knows its changes, and refuses what it cannot open', async () => {
    const { owner, image } = await withScreen();
    const id = await newLayout(owner);
    const zone = { ...ZONE, content: { type: 'media', id: image } };
    await save(owner, id, { zones: [zone] });
    await publish(owner, `/layouts/${id}`);
    const { snapshot } = await harness.db.layoutVersion.findFirstOrThrow({
      where: { layoutId: id },
    });
    // The same as before these buttons existed, so that no player gets a new version for nothing.
    expect(JSON.stringify(snapshot)).not.toMatch(/action|idle/);
    expect((await save(owner, id, { zones: [zone], idleSeconds: 60 })).hasChanges).toBe(false);
    expect((await save(owner, id, { idleSeconds: 61 })).hasChanges).toBe(true);
    await save(owner, id, { idleSeconds: 60 });
    const itself = { ...zone, action: show('layout', id) };
    expect((await save(owner, id, { zones: [itself] })).hasChanges).toBe(true);
    await owner.patch(`/layouts/${id}`, { idleSeconds: 1 }).expect(400);
    for (const action of [show('layout', randomUUID()), { type: 'jump' }, { type: 'show' }]) {
      await owner.patch(`/layouts/${id}`, { zones: [{ ...zone, action }] }).expect(400);
    }
    await owner.delete(`/layouts/${id}`).expect(204);
  });
});

describe('catalogues and albums', () => {
  it('reach the screen with their pictures, which then cannot be deleted', async () => {
    const { tenantId, owner, manifest, appData, image } = await withScreen();
    const page = await harness.readyMedia(tenantId);
    const { id: categoryId } = await bodyOf<{ id: string }>(
      owner.post('/catalog/categories', { name: 'Zetels' }).expect(201),
    );
    const sofa = {
      ...{ categoryId, name: 'Sofa', description: 'Leder', allergens: null },
      prices: [{ label: '', cents: 129_900 }],
    };
    const { id } = await bodyOf<{ id: string }>(
      owner.post('/catalog/products', { ...sofa, photoId: image }).expect(201),
    );
    await owner.post('/catalog/products', { ...sofa, name: 'Kruk' }).expect(201);
    const catalog = await harness.newApp(owner, {
      ...{ name: 'Toonzaal', type: 'catalog' },
      settings: {
        ...{ ...LOOK, title: '', categoryIds: [categoryId], soldOut: 'hide' },
        ...{ showPrices: true, showAllergens: false },
      },
    });
    const pages = { name: 'Folder', type: 'album' };
    const album = await harness.newApp(owner, {
      ...{ ...pages, settings: { ...LOOK, mediaIds: [page, image], autoSeconds: 0 } },
    });
    await setDefault(
      owner,
      'playlist',
      await newPlaylist(owner, [{ appId: catalog }, { appId: album }]),
    );
    const found = await manifest();
    const idsOf = (app: string) => found.pictures?.[app]?.map(({ mediaId }) => mediaId);
    expect(idsOf(album)).toEqual([page, image]);
    expect(idsOf(catalog)).toEqual([image]);
    const data = (await appData())[catalog];
    expect(data).toMatchObject({
      type: 'catalog',
      categories: [
        {
          name: 'Zetels',
          products: [
            { name: 'Sofa', photoId: image },
            { name: 'Kruk', photoId: null },
          ],
        },
      ],
    });

    await owner.delete(`/media/${image}`).expect(409);
    const { usedIn } = await bodyOf<{ usedIn: Usage[] }>(owner.get(`/media/${image}`));
    expect(usedIn.map(({ type }) => type)).toEqual(['app', 'product']);
    await owner.delete(`/catalog/categories/${categoryId}`).expect(409);

    // A photo stays when it is not mentioned, and an import does not touch it.
    await owner.put(`/catalog/products/${id}`, { ...sofa, name: 'Bank' }).expect(204);
    const rows = [{ category: 'Zetels', name: 'Bank', description: 'Stof' }];
    await owner.post('/catalog/import', { rows }).expect(200);
    const photos = async () =>
      (await bodyOf<Catalog>(owner.get('/catalog').expect(200))).categories.flatMap((it) =>
        it.products.map(({ photo }) => photo?.id ?? null),
      );
    // Without a small version there is nothing to show in the dashboard.
    expect(await photos()).toEqual([null, null]);
    await harness.db.mediaFile.create({
      data: {
        ...{ tenantId, assetId: image, kind: 'thumbnail', objectKey: randomUUID() },
        ...{ sha256: 'a'.repeat(64), mimeType: 'image/webp', sizeBytes: 1, width: 1, height: 1 },
      },
    });
    expect(await photos()).toEqual([image, null]);
    await owner.put(`/catalog/products/${id}`, { ...sofa, photoId: null }).expect(204);
    // Screens still show it.
    expect((await manifest()).pictures?.[catalog]).toHaveLength(1);
    const { usedIn: still } = await bodyOf<{ usedIn: Usage[] }>(owner.get(`/media/${image}`));
    expect(still).toContainEqual({ type: 'product', id, name: 'Sofa' });
    await owner.post('/catalog/publish').expect(204);
    expect((await manifest()).pictures?.[catalog]).toEqual([]);
    const song = { mimeType: 'audio/mp4', durationMs: 1_000, width: 0, height: 0 };
    const photoId = await harness.readyMedia(tenantId, song);
    await owner.put(`/catalog/products/${id}`, { ...sofa, photoId }).expect(400);
  });
});

describe('buttons and sensors', () => {
  const button = (changes: object) => ({
    ...{ name: 'Bel', input: { type: 'pin', pin: 17 }, seconds: 20, enabled: true, ...changes },
  });

  it('bring their content to the screens that have them', async () => {
    const { owner, group, player, manifest, image } = await withScreen();
    const [base, film] = [
      await newPlaylist(owner, [{ mediaId: image }], 'Basis'),
      await newPlaylist(owner, [{ mediaId: image }]),
    ];
    await setDefault(owner, 'playlist', base);
    const content = { type: 'playlist', id: film };
    const targets = [{ type: 'screen_group', id: group.id }];
    const create = (changes: object) =>
      bodyOf<Trigger>(
        owner.post('/triggers', button({ content, targets, ...changes })).expect(201),
      );
    const first = await create({});
    expect(first).toMatchObject({
      ...{ input: { type: 'pin', pin: 17 }, content: { name: 'Film' }, seconds: 20 },
      targets: [{ ...targets[0], name: 'Wand' }],
    });
    // The same key as the pin, so the oldest one keeps it.
    await create({ name: 'Dubbel', input: { type: 'key', code: 'F18' } });
    const other = await create({ name: 'Anders', input: { type: 'key', code: 'KeyA' } });
    const found = await manifest();
    expect(found.triggers).toEqual([
      { id: first.id, code: 'F18', content, seconds: 20 },
      { id: other.id, code: 'KeyA', content, seconds: 20 },
    ]);
    expect(Object.keys(found.playlists).sort()).toEqual([base, film].sort());
    await owner.delete(`/playlists/${film}`).expect(409);

    // A screen that was put back keeps the buttons of now.
    await owner.post(`/players/${player.id}/rollback`, { version: found.version }).expect(204);
    await owner.delete(`/triggers/${first.id}`).expect(204);
    const changed = button({ content, targets, input: { type: 'key', code: 'KeyB' } });
    await owner.put(`/triggers/${other.id}`, changed).expect(200);
    expect((await manifest()).triggers?.map(({ code }) => code)).toEqual(['F18', 'KeyB']);

    const list = await bodyOf<Trigger[]>(owner.get('/triggers').expect(200));
    expect(list.map(({ name }) => name)).toEqual(['Bel', 'Dubbel']);
    for (const { id } of list) {
      await owner.put(`/triggers/${id}`, { ...changed, enabled: false }).expect(200);
    }
    const quiet = await manifest();
    expect(quiet.triggers).toBeUndefined();
    expect(Object.keys(quiet.playlists)).toEqual([base]);
  });

  it('are refused with a wrong key, pin or content', async () => {
    const { owner, player, image } = await withScreen();
    const draft = await bodyOf<Playlist>(owner.post('/playlists', { name: 'P' }).expect(201));
    const film = await newPlaylist(owner, [{ mediaId: image }]);
    const targets = [{ type: 'player', id: player.id }];
    const good = button({ content: { type: 'playlist', id: film }, targets });
    const post = (changes: object) => owner.post('/triggers', { ...good, ...changes });
    await post({ input: { type: 'pin', pin: 4 } }).expect(400);
    await post({ input: { type: 'key', code: '<b>' } }).expect(400);
    await post({ seconds: 1 }).expect(400);
    await post({ targets: [] }).expect(400);
    await post({ targets: [...targets, ...targets] }).expect(400);
    await post({ targets: [{ type: 'player', id: randomUUID() }] }).expect(400);
    await post({ content: { type: 'playlist', id: draft.id } }).expect(409);
    await post({}).expect(201);
  });
});

describe('screens that play in sync', () => {
  const WALL = { mode: 'wall', columns: 2, rows: 1, pictureWidthMm: 1_000, gapMm: 20 };

  it('know their place in the wall, and show no advertisements or buttons', async () => {
    const { owner, group, player, manifest, image } = await withScreen();
    const second = await newPlayer(owner, { screenGroupId: group.id });
    const film = await newPlaylist(owner, [{ mediaId: image }]);
    await setDefault(owner, 'playlist', film);
    const trigger = {
      ...{ name: 'Bel', input: { type: 'pin', pin: 5 }, seconds: 20, enabled: true },
      ...{ content: { type: 'playlist', id: film } },
      targets: [{ type: 'player', id: player.id }],
    };
    await owner.post('/triggers', trigger).expect(201);
    const update = (sync: object) =>
      bodyOf<ScreenGroup>(owner.patch(`/screen-groups/${group.id}`, { sync }).expect(200));
    expect(await manifest()).not.toHaveProperty('sync');
    expect((await update({ mode: 'together' })).sync).toEqual({ mode: 'together' });
    expect(await manifest()).toMatchObject({ sync: { wall: null }, triggers: [{ code: 'F13' }] });

    const places = [
      { playerId: player.id, column: 1, row: 0 },
      { playerId: second.id, column: 0, row: 0 },
    ];
    const { sync } = await update({ ...WALL, places });
    expect(sync).toEqual({ ...WALL, places: [places[1], places[0]] });
    const found = await manifest();
    const wall = { columns: 2, rows: 1, column: 1, row: 0, gap: 0.02 };
    expect(found.sync).toEqual({ wall });
    expect(found).not.toHaveProperty('triggers');
    // Changing only the name keeps the wall.
    await owner.patch(`/screen-groups/${group.id}`, { name: 'Etalage' }).expect(200);
    expect((await manifest()).sync).toEqual({ wall });

    // Who leaves the group gives up its place.
    await owner.patch(`/players/${player.id}`, { name: 'Links' }).expect(200);
    expect((await manifest()).sync).toEqual({ wall });
    await owner.patch(`/players/${player.id}`, { screenGroupId: null }).expect(200);
    expect(await manifest()).not.toHaveProperty('sync');
    await owner.patch(`/players/${player.id}`, { screenGroupId: group.id }).expect(200);
    expect((await manifest()).sync).toEqual({ wall: null });
    await owner.delete(`/screen-groups/${group.id}`).expect(204);
    const { items } = await bodyOf<Page<Player>>(owner.get('/players').expect(200));
    expect(items.map(({ screenGroup }) => screenGroup)).toEqual([null, null]);
  });

  it('cannot hang in the same place, outside the wall or in another group', async () => {
    const { owner, group, player } = await withScreen();
    const [mate, stranger] = [
      await newPlayer(owner, { screenGroupId: group.id }),
      await newPlayer(owner),
    ];
    const patch = (changes: object) =>
      owner.patch(`/screen-groups/${group.id}`, { sync: { ...WALL, places: [], ...changes } });
    const at = (playerId: string, column: number, row = 0) => ({ playerId, column, row });
    await patch({ places: [at(player.id, 0), at(mate.id, 0)] }).expect(400);
    await patch({ places: [at(player.id, 0), at(player.id, 1)] }).expect(400);
    await patch({ places: [at(player.id, 2)] }).expect(400);
    await patch({ places: [at(player.id, 0, 1)] }).expect(400);
    await patch({ places: [at(stranger.id, 0)] }).expect(400);
    await patch({ columns: 1 }).expect(400);
    await patch({ places: [at(player.id, 0), at(mate.id, 1)] }).expect(200);
    // Swapping two screens is one change.
    await patch({ places: [at(player.id, 1), at(mate.id, 0)] }).expect(200);
  });

  it('get the time, but only with their own credential', async () => {
    const { device } = await withScreen();
    const before = Date.now();
    const { now } = await bodyOf<{ now: number }>(device.call('get', '/time').expect(200));
    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(Date.now());
    await device.call('get', '/time', 'wrong').expect(401);
  });
});
