import { randomUUID } from 'node:crypto';
import type {
  App,
  AppData,
  AppDetail,
  AuditEntry,
  Layout,
  LayoutDetail,
  Page,
  Playlist,
  PlaylistDetail,
  WeatherSource,
} from '@dsignos/contracts';
import { type AppFeedsReply, openFeeds, openManifest } from '@dsignos/player-protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOwner, Device, newPlayer, offerFor } from './support/device.js';
import { bodyOf, type Client, CLOCK, Harness, LOOK } from './support/harness.js';

let harness: Harness;
beforeAll(async () => {
  harness = await Harness.start();
});
afterAll(() => harness.stop());

const GENT: WeatherSource = { name: 'Gent', latitude: 51.05, longitude: 3.72 };
const WEATHER = {
  ...{ name: 'Weer', type: 'weather', source: GENT },
  settings: { ...LOOK, show: 'now' },
};
const SECRET_URL = 'https://calendar.example/private-a1b2c3/basic.ics';
const AGENDA = {
  ...{ name: 'Agenda', type: 'agenda', source: { url: SECRET_URL } },
  settings: { ...LOOK, title: 'Deze week', days: 7, maxEvents: 5, showLocation: true },
};
const WIFI = {
  ...{ name: 'Wifi', type: 'wifi' },
  settings: {
    ...{ ...LOOK, title: '', ssid: 'Gasten', security: 'wpa', password: 'koffie123' },
    ...{ hidden: false, showPassword: true },
  },
};
const DATA: AppData = {
  ...{ type: 'weather', place: 'Gent', attribution: 'A source', days: [] },
  hours: [{ at: '2026-12-29T10:00:00.000Z', temperature: 8, icon: 'rain' }],
};

const fetched = (tenantId: string, appId: string, data: AppData = DATA) =>
  harness.db.appFeed.update({
    where: { tenantId_appId: { tenantId, appId } },
    data: { data, fetchedAt: new Date(), problem: null },
  });

const read = (client: Client, id: string) =>
  bodyOf<AppDetail>(client.get(`/apps/${id}`).expect(200));

async function newPlaylist(client: Client, items: object[]): Promise<string> {
  const { id } = await bodyOf<Playlist>(client.post('/playlists', { name: 'Menu' }).expect(201));
  await client.patch(`/playlists/${id}`, { items }).expect(200);
  return id;
}

const publish = (client: Client, path: string) => client.post(`${path}/publish`).expect(200);

const setDefault = (client: Client, id: string, type = 'playlist') =>
  client.put('/default-content', { scope: { type: 'tenant' }, content: { type, id } }).expect(200);

/** A customer with one screen, and what its device receives. */
async function withScreen() {
  const { tenantId, owner } = await createOwner(harness);
  const player = await newPlayer(owner);
  const { code, credential, manifestKey } = await offerFor(harness);
  await owner.post(`/players/${player.id}/pair`, { code }).expect(200);
  const device = new Device(harness, credential);
  const manifest = async () => {
    const reply = await device.call('get', '/manifest').expect(200);
    return openManifest((reply.body as { manifest: never }).manifest, manifestKey);
  };
  const appData = async (have?: string) => {
    const query = have ? `?have=${have}` : '';
    const { feeds } = await bodyOf<AppFeedsReply>(
      device.call('get', `/app-data${query}`).expect(200),
    );
    return feeds && openFeeds(feeds, manifestKey);
  };
  return { tenantId, owner, playerId: player.id, device, manifest, appData };
}

describe('apps', () => {
  it('are saved, listed, changed and deleted, with a trace of who did it', async () => {
    const { owner } = await createOwner(harness);
    const id = await harness.newApp(owner);
    const settings = { ...CLOCK.settings, face: 'analog', timezone: 'Asia/Tokyo' };
    const changed = await bodyOf<AppDetail>(
      owner.put(`/apps/${id}`, { ...CLOCK, name: 'Tokio', settings }).expect(200),
    );
    expect(changed).toMatchObject({ id, name: 'Tokio', app: { type: 'clock', settings } });
    expect(changed).toMatchObject({ feed: null, source: null, usedIn: [] });
    const list = await bodyOf<Page<App>>(owner.get('/apps').expect(200));
    expect(list.items).toMatchObject([{ id, name: 'Tokio' }]);
    await owner.delete(`/apps/${id}`).expect(204);
    await owner.get(`/apps/${id}`).expect(404);

    const audit = await bodyOf<Page<AuditEntry>>(owner.get('/audit-logs').expect(200));
    const actions = audit.items.filter(({ resourceId }) => resourceId === id);
    expect(actions.map(({ action }) => action)).toEqual([
      ...['app.deleted', 'app.updated', 'app.created'],
    ]);
  });

  it('refuse code, wrong settings and another type', async () => {
    const { owner } = await createOwner(harness);
    const save = (changes: object) => owner.post('/apps', { ...CLOCK, ...changes });
    await save({ type: 'html', settings: { html: '<script>' } }).expect(400);
    await save({ settings: { ...CLOCK.settings, color: 'url(https://x.example)' } }).expect(400);
    await save({ settings: { ...CLOCK.settings, timezone: 'Mars/Base' } }).expect(400);
    // Only what gets its data from outside has a source.
    await save({ source: GENT }).expect(400);
    await save({ ...WEATHER, source: undefined }).expect(400);
    await save({ ...WEATHER, source: { ...GENT, latitude: 91 } }).expect(400);
    for (const url of ['http://calendar.example/a.ics', 'file:///etc/passwd', 'calendar']) {
      await save({ ...AGENDA, source: { url } }).expect(400);
    }
    const short = { ...WIFI.settings, password: 'short' };
    await save({ ...WIFI, settings: short }).expect(400);

    const id = await harness.newApp(owner);
    await owner.put(`/apps/${id}`, WEATHER).expect(400);
  });

  it('are limited in number', async () => {
    const { tenantId, owner } = await createOwner(harness);
    const { name, type, settings } = CLOCK;
    await harness.db.app.createMany({
      data: Array.from({ length: 199 }, () => ({ tenantId, name, type, settings })),
    });
    const answers = await Promise.all([owner.post('/apps', CLOCK), owner.post('/apps', CLOCK)]);
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
  });

  it('show the address of a calendar only to who may change it, and never log it', async () => {
    const { tenantId, owner } = await createOwner(harness);
    const id = await harness.newApp(owner, {
      ...{ ...AGENDA, source: { url: SECRET_URL.replace('https', 'webcal') } },
    });
    await harness.newApp(owner, WIFI);
    expect((await read(owner, id)).source).toEqual({ url: SECRET_URL });
    const viewer = await harness.member(tenantId, 'viewer');
    expect((await read(viewer, id)).source).toEqual({ url: 'https://calendar.example/…' });
    const others = [await viewer.get('/apps').expect(200), await owner.get('/audit-logs')];
    for (const { body } of others) expect(JSON.stringify(body)).not.toContain('a1b2c3');
    expect(JSON.stringify(others[1]?.body)).not.toContain('koffie123');
  });

  it('forget the weather of the old place, but not after another change', async () => {
    const { tenantId, owner } = await createOwner(harness);
    const id = await harness.newApp(owner, WEATHER);
    expect((await read(owner, id)).feed).toEqual({ data: null, fetchedAt: null, problem: null });
    await fetched(tenantId, id);
    await owner.put(`/apps/${id}`, { ...WEATHER, name: 'Buiten' }).expect(200);
    expect((await read(owner, id)).feed?.data).toEqual(DATA);

    const feed = () => harness.db.appFeed.findFirstOrThrow({ where: { tenantId, appId: id } });
    const { revision } = await feed();
    const brugge = { name: 'Brugge', latitude: 51.21, longitude: 3.22 };
    await owner.put(`/apps/${id}`, { ...WEATHER, source: brugge }).expect(200);
    expect((await read(owner, id)).feed?.data).toBeNull();
    // A fetch that was already running sees that it is too late.
    expect((await feed()).revision).toBe(revision + 1);
  });

  it.each([
    ['editor', 200, true],
    ['viewer', 200, false],
    ['advertiser', 403, false],
  ] as const)('of a customer are open to %s as the role says', async (role, canRead, manage) => {
    const { tenantId, owner } = await createOwner(harness);
    const id = await harness.newApp(owner);
    const client = await harness.member(tenantId, role);
    const allowed = (status: number) => (manage ? status : 403);
    await client.get('/apps').expect(canRead);
    await client.get(`/apps/${id}`).expect(canRead);
    await client.post('/apps', CLOCK).expect(allowed(201));
    await client.put(`/apps/${id}`, CLOCK).expect(allowed(200));
    await client.delete(`/apps/${id}`).expect(allowed(204));
  });
});

describe('an app in use', () => {
  it('plays in a playlist, between the rest, for its own or the usual time', async () => {
    const { tenantId, owner } = await createOwner(harness);
    const [appId, mediaId] = [await harness.newApp(owner), await harness.readyMedia(tenantId)];
    const id = await newPlaylist(owner, [{ appId }, { mediaId }, { appId, durationMs: 5_000 }]);
    const saved = await bodyOf<PlaylistDetail>(owner.get(`/playlists/${id}`).expect(200));
    expect(saved.items).toMatchObject([
      { app: { id: appId, name: 'Klok' }, playsMs: 15_000 },
      { media: { id: mediaId } },
      { app: { id: appId }, playsMs: 5_000 },
    ]);
    expect(saved.totalMs).toBe(30_000);
    await publish(owner, `/playlists/${id}`);
    const { snapshot } = await harness.db.playlistVersion.findFirstOrThrow({
      where: { playlistId: id },
    });
    expect(snapshot).toMatchObject({
      items: [{ mediaId }],
      apps: [
        { at: 0, appId, durationMs: 15_000 },
        { at: 2, appId, durationMs: 5_000 },
      ],
    });
    // An item is one thing only.
    const items = [{ appId, mediaId }];
    await owner.patch(`/playlists/${id}`, { items }).expect(400);
    await owner.patch(`/playlists/${id}`, { items: [{ appId: randomUUID() }] }).expect(400);
  });

  it('cannot be deleted while a draft or a screen shows it', async () => {
    const { tenantId, owner } = await createOwner(harness);
    const [appId, mediaId] = [await harness.newApp(owner), await harness.readyMedia(tenantId)];
    const playlist = await newPlaylist(owner, [{ appId }]);
    await owner.delete(`/apps/${appId}`).expect(409);
    await publish(owner, `/playlists/${playlist}`);
    await owner.patch(`/playlists/${playlist}`, { items: [{ mediaId }] }).expect(200);
    await owner.delete(`/apps/${appId}`).expect(409);
    await publish(owner, `/playlists/${playlist}`);

    const { id: layout } = await bodyOf<Layout>(
      owner.post('/layouts', { name: 'Raam', width: 1920, height: 1080 }).expect(201),
    );
    const zone = { name: 'Z', x: 0, y: 0, width: 100, height: 100, fit: 'cover' };
    const zones = [{ ...zone, content: { type: 'app', id: appId } }];
    await bodyOf<LayoutDetail>(owner.patch(`/layouts/${layout}`, { zones }).expect(200));
    expect((await read(owner, appId)).usedIn).toEqual([
      { type: 'layout', id: layout, name: 'Raam' },
    ]);
    await owner.delete(`/apps/${appId}`).expect(409);
    await owner.delete(`/layouts/${layout}`).expect(204);
    await owner.delete(`/apps/${appId}`).expect(204);
  });

  it('reaches the screen without its source, and changes there without publishing', async () => {
    const { owner, manifest, playerId } = await withScreen();
    const appId = await harness.newApp(owner, AGENDA);
    const unused = await harness.newApp(owner);
    const playlist = await newPlaylist(owner, [{ appId }]);
    await publish(owner, `/playlists/${playlist}`);
    await setDefault(owner, playlist);
    const first = await manifest();
    expect(first.apps).toEqual({ [appId]: { type: 'agenda', settings: AGENDA.settings } });
    expect(JSON.stringify(first)).not.toContain('a1b2c3');
    expect(first.apps).not.toHaveProperty(unused);

    const settings = { ...AGENDA.settings, title: 'Volgende week' };
    await owner.put(`/apps/${appId}`, { ...AGENDA, settings }).expect(200);
    const second = await manifest();
    expect(second.version).toBe(first.version + 1);
    expect(second.apps?.[appId]).toMatchObject({ settings: { title: 'Volgende week' } });

    // Held on the first version, the screen keeps the app, which then cannot be deleted.
    await owner.post(`/players/${playerId}/rollback`, { version: first.version }).expect(204);
    await owner.put('/default-content', { scope: { type: 'tenant' }, content: null }).expect(200);
    await owner.delete(`/playlists/${playlist}`);
    expect((await manifest()).apps).toHaveProperty(appId);
    expect((await read(owner, appId)).usedIn).toContainEqual({
      ...{ type: 'player', id: playerId, name: 'Toog' },
    });
    await owner.delete(`/apps/${appId}`).expect(409);
  });

  it('gives a screen the data of only its own apps, and only news', async () => {
    const { tenantId, owner, manifest, appData } = await withScreen();
    const appId = await harness.newApp(owner, WEATHER);
    const elsewhere = await harness.newApp(owner, WEATHER);
    await fetched(tenantId, elsewhere);
    expect((await appData())?.apps).toEqual({});
    const playlist = await newPlaylist(owner, [{ appId }]);
    await publish(owner, `/playlists/${playlist}`);
    await setDefault(owner, playlist);
    const { version } = await manifest();
    const empty = await appData();
    expect(empty?.apps).toEqual({});

    await fetched(tenantId, appId);
    const found = await appData(empty?.digest);
    expect(found?.apps).toEqual({ [appId]: DATA });
    expect(await appData(found?.digest)).toBeNull();
    // The weather is no reason to send the whole manifest again.
    expect((await manifest()).version).toBe(version);
  });

  it('gives its data to nobody without the credential of a screen', async () => {
    const { owner, device } = await withScreen();
    await device.call('get', '/app-data', 'wrong').expect(401);
    await owner.get('/players/app-data').expect(401);
    await device.call('get', '/app-data?have=x').expect(400);
  });
});
