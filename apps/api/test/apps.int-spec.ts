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
    where: { tenantId_appId_stage: { tenantId, appId, stage: 'published' } },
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
      ...['app.deleted', 'app.updated', 'app.published', 'app.created'],
    ]);
  });

  it('keep changes as a draft until they are published', async () => {
    const { owner, manifest } = await withScreen();
    const { id } = await bodyOf<App>(owner.post('/apps', CLOCK).expect(201));
    expect(await read(owner, id)).toMatchObject({ published: null, hasChanges: true });
    const playlist = await newPlaylist(owner, [{ appId: id }]);
    const refused = await owner.post(`/playlists/${playlist}/publish`).expect(409);
    expect(refused.body).toMatchObject({ error: { code: 'APPS_NOT_PUBLISHED' } });
    await publish(owner, `/apps/${id}`);
    await publish(owner, `/playlists/${playlist}`);
    await setDefault(owner, playlist);
    const first = await manifest();

    const settings = { ...CLOCK.settings, title: 'Later' };
    await owner.put(`/apps/${id}`, { ...CLOCK, settings }).expect(200);
    expect(await read(owner, id)).toMatchObject({
      ...{ app: { settings }, published: { version: 1 }, hasChanges: true },
    });
    expect((await manifest()).version).toBe(first.version);
    await publish(owner, `/apps/${id}`);
    expect(await read(owner, id)).toMatchObject({ published: { version: 2 }, hasChanges: false });
    const next = await manifest();
    expect(next.version).toBe(first.version + 1);
    expect(next.apps?.[id]).toMatchObject({ settings: { title: 'Later' } });

    // Repeating it, or another name, changes nothing on a screen.
    await publish(owner, `/apps/${id}`);
    await owner.put(`/apps/${id}`, { ...CLOCK, settings, name: 'Uurwerk' }).expect(200);
    expect(await read(owner, id)).toMatchObject({ published: { version: 2 }, hasChanges: false });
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

    const feeds = () =>
      harness.db.appFeed.findMany({ where: { tenantId, appId: id }, orderBy: { stage: 'asc' } });
    const move = (name: string) =>
      owner.put(`/apps/${id}`, { ...WEATHER, source: { ...GENT, name } }).expect(200);
    await move('Brugge');
    expect((await read(owner, id)).feed?.data).toBeNull();
    // Screens go on with the place that is published.
    expect(await feeds()).toMatchObject([
      { stage: 'draft', data: null, revision: 1 },
      { stage: 'published', data: DATA },
    ]);
    // A fetch that was already running sees that it is too late.
    await move('Aalst');
    expect(await feeds()).toMatchObject([{ stage: 'draft', revision: 2 }, { stage: 'published' }]);
    // Back to what is published, so there is nothing to fetch.
    await owner.put(`/apps/${id}`, WEATHER).expect(200);
    expect(await feeds()).toMatchObject([{ stage: 'published', data: DATA }]);
    expect(await read(owner, id)).toMatchObject({ hasChanges: false, feed: { data: DATA } });

    await move('Brugge');
    await harness.db.appFeed.updateMany({
      where: { tenantId, appId: id, stage: 'draft' },
      data: { data: { ...DATA, place: 'Brugge' } },
    });
    await publish(owner, `/apps/${id}`);
    expect(await feeds()).toMatchObject([{ stage: 'published', data: { place: 'Brugge' } }]);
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
    await client.post(`/apps/${id}/publish`).expect(allowed(200));
    await client.delete(`/apps/${id}`).expect(allowed(204));
  });
});

const PAGE = {
  ...{ name: 'Site', type: 'webpage' },
  settings: { url: 'https://www.example.be/', zoom: 100, top: 0, refreshMinutes: 60 },
};
const RADIO = { name: 'Radio', type: 'radio', settings: { url: 'https://radio.example/live' } };
const MUSIC = (mediaIds: string[], shuffle = false) => ({
  ...{ name: 'Muziek', type: 'music', settings: { mediaIds, shuffle } },
});
const SONG = { mimeType: 'audio/mp4', width: 0, height: 0, durationMs: 180_000 };

describe('web pages, live pictures and music', () => {
  it('are checked again only when their address changes', async () => {
    const { tenantId, owner } = await createOwner(harness);
    const id = await harness.newApp(owner, PAGE);
    expect((await read(owner, id)).feed).toEqual({ data: null, fetchedAt: null, problem: null });
    const where = { tenantId_appId_stage: { tenantId, appId: id, stage: 'published' } };
    await harness.db.appFeed.update({
      where,
      data: { fetchedAt: new Date(), problem: 'no_embedding' },
    });
    const zoomed = { ...PAGE, settings: { ...PAGE.settings, zoom: 150 } };
    await owner.put(`/apps/${id}`, zoomed).expect(200);
    expect((await read(owner, id)).feed?.problem).toBe('no_embedding');
    const moved = { ...PAGE, settings: { ...PAGE.settings, url: 'https://www.example.be/menu' } };
    await owner.put(`/apps/${id}`, moved).expect(200);
    expect((await read(owner, id)).feed).toEqual({ data: null, fetchedAt: null, problem: null });
  });

  it('never open something in the network of the customer', async () => {
    const { owner } = await createOwner(harness);
    for (const url of ['http://a.example/', 'https://192.168.1.1/', 'https://kassa.local/']) {
      for (const app of [PAGE, RADIO]) {
        await owner.post('/apps', { ...app, settings: { ...app.settings, url } }).expect(400);
      }
    }
  });

  it('use only sound of this customer, which then cannot be deleted', async () => {
    const { tenantId, owner } = await createOwner(harness);
    const other = await createOwner(harness);
    const theirs = await harness.readyMedia(other.tenantId, SONG);
    const [song, picture] = [
      await harness.readyMedia(tenantId, SONG),
      await harness.readyMedia(tenantId),
    ];
    for (const id of [theirs, picture, randomUUID()]) {
      await owner.post('/apps', MUSIC([song, id])).expect(400);
    }
    await owner.post('/apps', MUSIC([song, song])).expect(400);
    const id = await harness.newApp(owner, MUSIC([song]));
    await owner.delete(`/media/${song}`).expect(409);
    const detail = await bodyOf<{ usedIn: object[] }>(owner.get(`/media/${song}`).expect(200));
    expect(detail.usedIn).toEqual([{ type: 'app', id, name: 'Muziek' }]);

    const shown = await bodyOf<Page<{ id: string }>>(owner.get('/media?kind=shown').expect(200));
    expect(shown.items.map((it) => it.id)).toEqual([picture]);
    const heard = await bodyOf<Page<{ id: string }>>(owner.get('/media?kind=audio').expect(200));
    expect(heard.items.map((it) => it.id)).toEqual([song]);
    await owner.delete(`/apps/${id}`).expect(204);
    await owner.delete(`/media/${song}`).expect(204);
  });

  it('cannot be mixed up: sound is not an item, and a page is not music', async () => {
    const { tenantId, owner } = await createOwner(harness);
    const other = await createOwner(harness);
    const [page, radio] = [await harness.newApp(owner, PAGE), await harness.newApp(owner, RADIO)];
    const theirs = await harness.newApp(other.owner, RADIO);
    const song = await harness.readyMedia(tenantId, SONG);
    const playlist = await newPlaylist(owner, [{ appId: page }]);
    const { id: layout } = await bodyOf<Layout>(
      owner.post('/layouts', { name: 'Raam', width: 1920, height: 1080 }).expect(201),
    );
    const zone = { name: 'Z', x: 0, y: 0, width: 100, height: 100, fit: 'cover' };
    for (const items of [[{ appId: radio }], [{ mediaId: song }]]) {
      await owner.patch(`/playlists/${playlist}`, { items }).expect(400);
    }
    for (const content of [
      { type: 'app', id: radio },
      { type: 'media', id: song },
    ]) {
      await owner.patch(`/layouts/${layout}`, { zones: [{ ...zone, content }] }).expect(400);
    }
    for (const musicAppId of [page, theirs, randomUUID()]) {
      await owner.patch(`/playlists/${playlist}`, { musicAppId }).expect(400);
      await owner.patch(`/layouts/${layout}`, { musicAppId }).expect(400);
    }
    await owner.patch(`/playlists/${playlist}`, { musicAppId: radio }).expect(200);
    await owner.patch(`/layouts/${layout}`, { musicAppId: radio }).expect(200);
    expect((await read(owner, radio)).usedIn).toHaveLength(2);
    await owner.delete(`/apps/${radio}`).expect(409);
  });

  it('reach the screen with their files, but only from what is planned', async () => {
    const { tenantId, owner, manifest, playerId } = await withScreen();
    const [first, second] = [
      await harness.readyMedia(tenantId, SONG),
      await harness.readyMedia(tenantId, SONG),
    ];
    const [music, radio, page] = [
      await harness.newApp(owner, MUSIC([second, first], true)),
      await harness.newApp(owner, RADIO),
      await harness.newApp(owner, PAGE),
    ];
    const inner = await newPlaylist(owner, [{ appId: page }]);
    await owner.patch(`/playlists/${inner}`, { musicAppId: radio }).expect(200);
    await publish(owner, `/playlists/${inner}`);
    const outer = await newPlaylist(owner, [{ playlistId: inner }]);
    await publish(owner, `/playlists/${outer}`);
    const change = await owner.patch(`/playlists/${outer}`, { musicAppId: music }).expect(200);
    expect(change.body).toMatchObject({ hasChanges: true, musicAppId: music });
    await publish(owner, `/playlists/${outer}`);
    await setDefault(owner, outer);

    const found = await manifest();
    expect(found.playlists[outer]?.musicAppId).toBe(music);
    expect(found.playlists[inner]).not.toHaveProperty('musicAppId');
    expect(Object.keys(found.apps ?? {}).sort()).toEqual([music, page].sort());
    expect(found.music?.[music]?.map(({ mediaId }) => mediaId)).toEqual([second, first]);

    // Another order comes after publishing the app, and an earlier version keeps its files.
    await owner.put(`/apps/${music}`, MUSIC([first])).expect(200);
    expect((await manifest()).version).toBe(found.version);
    await publish(owner, `/apps/${music}`);
    const next = await manifest();
    expect(next.version).toBe(found.version + 1);
    expect(next.music?.[music]?.map(({ mediaId }) => mediaId)).toEqual([first]);
    await owner.post(`/players/${playerId}/rollback`, { version: found.version }).expect(204);
    expect((await manifest()).music?.[music]).toHaveLength(2);
    await owner.delete(`/media/${second}`).expect(409);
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

  it('reaches the screen without its source, and changes there without publishing the playlist', async () => {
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
    await publish(owner, `/apps/${appId}`);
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
