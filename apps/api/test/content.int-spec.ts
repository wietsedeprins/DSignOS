import { randomUUID } from 'node:crypto';
import type {
  AuditEntry,
  Layout,
  LayoutDetail,
  LayoutSnapshot,
  MediaDetail,
  Page,
  Playlist,
  PlaylistDetail,
  PlaylistSnapshot,
  SaveZone,
} from '@dsignos/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bodyOf, type Client, Harness } from './support/harness.js';

let harness: Harness;
beforeAll(async () => {
  harness = await Harness.start();
});
afterAll(() => harness.stop());

async function newOwner() {
  const tenantId = await harness.createTenant();
  return { tenantId, owner: await harness.member(tenantId, 'owner') };
}

const video = (tenantId: string, durationMs = 30_000) =>
  harness.readyMedia(tenantId, { mimeType: 'video/mp4', durationMs });

const newPlaylist = async (client: Client, name = 'Lunch') =>
  (await bodyOf<Playlist>(client.post('/playlists', { name }).expect(201))).id;

const LANDSCAPE = { width: 1920, height: 1080 };
const PORTRAIT = { width: 1080, height: 1920 };
const newLayout = async (client: Client, size = LANDSCAPE) =>
  (await bodyOf<Layout>(client.post('/layouts', { name: 'Toog', ...size }).expect(201))).id;

const setItems = (client: Client, id: string, items: object[]) =>
  bodyOf<PlaylistDetail>(client.patch(`/playlists/${id}`, { items }).expect(200));

const publish = <T>(client: Client, path: string) =>
  bodyOf<T>(client.post(`${path}/publish`).expect(200));

const zone = (changes: Partial<SaveZone> = {}): SaveZone => ({
  ...{ name: 'Hoofdzone', x: 0, y: 0, width: 1920, height: 1080, fit: 'contain' },
  ...{ lock: 'none', action: null, content: null },
  ...changes,
});

const setZones = (client: Client, id: string, zones: SaveZone[]) =>
  bodyOf<LayoutDetail>(client.patch(`/layouts/${id}`, { zones }).expect(200));

const ids = ({ items }: PlaylistDetail) => items.map(({ media }) => media?.id);

describe('playlists', () => {
  it('keep items in order, with their own or the usual length', async () => {
    const { tenantId, owner } = await newOwner();
    const [image, film] = [await harness.readyMedia(tenantId), await video(tenantId)];
    const id = await newPlaylist(owner);
    const saved = await setItems(owner, id, [
      { mediaId: image },
      { mediaId: film },
      { mediaId: image, durationMs: 4_000 },
      { mediaId: film, durationMs: 5_000 },
    ]);
    expect(saved.items.map(({ playsMs }) => playsMs)).toEqual([10_000, 30_000, 4_000, 5_000]);
    expect(saved).toMatchObject({ itemCount: 4, totalMs: 49_000, published: null });

    const reordered = await setItems(owner, id, [{ mediaId: film }, { mediaId: image }]);
    expect(ids(reordered)).toEqual([film, image]);
    const list = await bodyOf<Page<Playlist>>(owner.get('/playlists').expect(200));
    expect(list.items).toMatchObject([{ id, itemCount: 2, totalMs: 40_000, hasChanges: true }]);
  });

  it('refuse what cannot be played', async () => {
    const { tenantId, owner } = await newOwner();
    const id = await newPlaylist(owner);
    const film = await video(tenantId);
    const save = (item: object) => owner.patch(`/playlists/${id}`, { items: [item] });
    await save({ mediaId: film, durationMs: 30_001 }).expect(400);
    await save({ mediaId: film, durationMs: 999 }).expect(400);
    await save({ mediaId: randomUUID() }).expect(400);
    const busy = await harness.readyMedia(tenantId, { status: 'processing' });
    await save({ mediaId: busy }).expect(400);
    await owner.post(`/playlists/${id}/publish`).expect(409);
  });

  it('are published as versions that a later change leaves alone', async () => {
    const { tenantId, owner } = await newOwner();
    const [a, b] = [await harness.readyMedia(tenantId), await video(tenantId)];
    const id = await newPlaylist(owner);
    await setItems(owner, id, [{ mediaId: a }]);
    const first = await publish<PlaylistDetail>(owner, `/playlists/${id}`);
    expect(first).toMatchObject({ published: { version: 1 }, hasChanges: false });
    // Publishing without a change adds nothing.
    expect(await publish(owner, `/playlists/${id}`)).toEqual(first);

    expect((await setItems(owner, id, [{ mediaId: b }])).hasChanges).toBe(true);
    // Back to what was published, so there is nothing to publish.
    expect((await setItems(owner, id, [{ mediaId: a }])).hasChanges).toBe(false);
    await setItems(owner, id, [{ mediaId: b, durationMs: 7_000 }]);
    const second = await publish<PlaylistDetail>(owner, `/playlists/${id}`);
    expect(second.published?.version).toBe(2);

    const versions = await harness.db.playlistVersion.findMany({
      where: { tenantId, playlistId: id },
      orderBy: { version: 'asc' },
    });
    const items = versions.map(({ snapshot }) => (snapshot as unknown as PlaylistSnapshot).items);
    expect(items).toMatchObject([
      [{ mediaId: a, durationMs: 10_000, sizeBytes: 100 }],
      [{ mediaId: b, durationMs: 7_000, mimeType: 'video/mp4' }],
    ]);
    await expect(
      harness.db.playlistVersion.updateMany({ where: { playlistId: id }, data: { version: 9 } }),
    ).rejects.toThrow('immutable');
    await expect(
      harness.db.playlistVersion.deleteMany({ where: { playlistId: id } }),
    ).rejects.toThrow('immutable');

    const audit = await bodyOf<Page<AuditEntry>>(owner.get('/audit-logs').expect(200));
    const published = audit.items.filter(({ action }) => action === 'playlist.published');
    expect(published.map(({ metadata }) => metadata.version)).toEqual([2, 1]);
  });

  it('give two people who publish at once one version', async () => {
    const { tenantId, owner } = await newOwner();
    const id = await newPlaylist(owner);
    await setItems(owner, id, [{ mediaId: await harness.readyMedia(tenantId) }]);
    await Promise.all([1, 2, 3].map(() => publish(owner, `/playlists/${id}`)));
    expect(await harness.db.playlistVersion.count({ where: { playlistId: id } })).toBe(1);
  });
});

describe('layouts', () => {
  it('hold media, a playlist and an app in zones on a fixed canvas', async () => {
    const { tenantId, owner } = await newOwner();
    const media = await harness.readyMedia(tenantId);
    const playlist = await newPlaylist(owner);
    await setItems(owner, playlist, [{ mediaId: media }]);
    const id = await newLayout(owner);
    const clock = await harness.newApp(owner);
    const corner = { name: 'Klok', x: 1720, y: 980, width: 200, height: 100 };
    const zones = [
      zone({ content: { type: 'playlist', id: playlist } }),
      zone({ name: 'Logo', width: 200, height: 100, content: { type: 'media', id: media } }),
      zone({ ...corner, content: { type: 'app', id: clock } }),
    ];
    const saved = await setZones(owner, id, zones);
    expect(saved.zones).toMatchObject([
      { content: { type: 'playlist', id: playlist, name: 'Lunch', cover: { id: media } } },
      { name: 'Logo', content: { type: 'media', media: { id: media } } },
      { name: 'Klok', content: { type: 'app', app: { id: clock, app: { type: 'clock' } } } },
    ]);

    // Screens cannot show a playlist that was never published.
    await owner.post(`/layouts/${id}/publish`).expect(409);
    await publish(owner, `/playlists/${playlist}`);
    const published = await publish<LayoutDetail>(owner, `/layouts/${id}`);
    expect(published).toMatchObject({ published: { version: 1 }, hasChanges: false });
    const row = await harness.db.layoutVersion.findFirstOrThrow({ where: { layoutId: id } });
    expect(row.snapshot as unknown as LayoutSnapshot).toMatchObject({
      ...{ width: 1920, height: 1080, background: '#000000' },
      zones: [
        { content: { type: 'playlist', playlistId: playlist } },
        { content: { type: 'media', media: { mediaId: media } } },
      ],
      appZones: [{ at: 2, ...corner, appId: clock }],
    });
    const recoloured = await bodyOf<LayoutDetail>(
      owner.patch(`/layouts/${id}`, { background: '#ffffff' }).expect(200),
    );
    expect(recoloured.hasChanges).toBe(true);
    const renamed = await bodyOf<LayoutDetail>(
      owner.patch(`/layouts/${id}`, { name: 'Raam', background: '#000000' }).expect(200),
    );
    expect(renamed).toMatchObject({ name: 'Raam', hasChanges: false });
  });

  it('refuse zones outside the canvas and code', async () => {
    const { owner } = await newOwner();
    const id = await newLayout(owner, PORTRAIT);
    const save = (value: object) => owner.patch(`/layouts/${id}`, { zones: [value] });
    await save(zone()).expect(400);
    await save(zone({ width: 1080, height: 1920 })).expect(200);
    await save(zone({ x: 1, width: 1080, height: 1920 })).expect(400);
    await save({ ...zone({ width: 1080 }), content: { type: 'app', id: randomUUID() } }).expect(
      400,
    );
    await save({ ...zone({ width: 1080 }), html: '<script>' }).expect(400);
  });

  it('cannot be published while a zone is empty', async () => {
    const { tenantId, owner } = await newOwner();
    const id = await newLayout(owner);
    await owner.post(`/layouts/${id}/publish`).expect(409);
    const media = await harness.readyMedia(tenantId);
    await setZones(owner, id, [zone({ content: { type: 'media', id: media } }), zone()]);
    await owner.post(`/layouts/${id}/publish`).expect(409);
  });
});

describe('deleting', () => {
  it('is refused for media in a draft or in what screens show', async () => {
    const { tenantId, owner } = await newOwner();
    const media = await harness.readyMedia(tenantId);
    const id = await newPlaylist(owner);
    await setItems(owner, id, [{ mediaId: media }]);
    await owner.delete(`/media/${media}`).expect(409);
    await publish(owner, `/playlists/${id}`);

    // Out of the draft, but still on the screens.
    await setItems(owner, id, [{ mediaId: await harness.readyMedia(tenantId) }]);
    await owner.delete(`/media/${media}`).expect(409);
    const detail = await bodyOf<MediaDetail>(owner.get(`/media/${media}`).expect(200));
    expect(detail).toMatchObject({
      status: 'ready',
      usedIn: [{ type: 'playlist', id, name: 'Lunch' }],
    });
    await publish(owner, `/playlists/${id}`);
    await owner.delete(`/media/${media}`).expect(204);
  });

  it('never leaves a playlist with media that somebody deletes at the same time', async () => {
    const { tenantId, owner } = await newOwner();
    const id = await newPlaylist(owner);
    for (let round = 0; round < 8; round++) {
      const media = await harness.readyMedia(tenantId);
      const [saved, deleted] = await Promise.all([
        owner.patch(`/playlists/${id}`, { items: [{ mediaId: media }] }),
        owner.delete(`/media/${media}`),
      ]);
      // Exactly one of them wins.
      expect([
        [200, 409],
        [400, 204],
      ]).toContainEqual([saved.status, deleted.status]);
    }
  });

  it('is refused for a playlist in a layout, until the layout lets it go', async () => {
    const { tenantId, owner } = await newOwner();
    const playlist = await newPlaylist(owner);
    await setItems(owner, playlist, [{ mediaId: await harness.readyMedia(tenantId) }]);
    await publish(owner, `/playlists/${playlist}`);
    const layout = await newLayout(owner);
    await setZones(owner, layout, [zone({ content: { type: 'playlist', id: playlist } })]);
    await owner.delete(`/playlists/${playlist}`).expect(409);
    await publish(owner, `/layouts/${layout}`);
    const other = { type: 'app' as const, id: await harness.newApp(owner) };
    await setZones(owner, layout, [zone({ content: other })]);
    const { usedIn } = await bodyOf<PlaylistDetail>(owner.get(`/playlists/${playlist}`));
    expect(usedIn).toEqual([{ type: 'layout', id: layout, name: 'Toog' }]);
    await owner.delete(`/playlists/${playlist}`).expect(409);
    await publish(owner, `/layouts/${layout}`);
    await owner.delete(`/playlists/${playlist}`).expect(204);
    await owner.get(`/playlists/${playlist}`).expect(404);
    await owner.delete(`/layouts/${layout}`).expect(204);
    expect(await harness.db.layoutVersion.count({ where: { tenantId } })).toBe(0);
  });
});

describe('access', () => {
  it('stops at the border of a tenant', async () => {
    const [a, b] = [await newOwner(), await newOwner()];
    const secret = await harness.readyMedia(b.tenantId, { name: 'Geheim' });
    const playlist = await newPlaylist(b.owner, 'Geheim');
    await setItems(b.owner, playlist, [{ mediaId: secret }]);
    await publish(b.owner, `/playlists/${playlist}`);
    const layout = await newLayout(b.owner);

    for (const path of [`/playlists/${playlist}`, `/layouts/${layout}`]) {
      const calls = (client: Client) => [
        client.get(path),
        client.patch(path, { name: 'Taken' }),
        client.post(`${path}/publish`),
        client.delete(path),
      ];
      for (const call of calls(a.owner)) await call.expect(404);
      for (const call of calls(a.owner.inTenant(b.tenantId))) await call.expect(403);
    }
    for (const path of ['/playlists', '/layouts']) {
      expect(await bodyOf(a.owner.get(path).expect(200))).toEqual({ items: [], nextCursor: null });
    }

    // Something of the other tenant cannot be put in content of the own tenant.
    const own = await newPlaylist(a.owner);
    await a.owner.patch(`/playlists/${own}`, { items: [{ mediaId: secret }] }).expect(400);
    const ownLayout = await newLayout(a.owner);
    for (const content of [
      { type: 'media', id: secret },
      { type: 'playlist', id: playlist },
    ] as const) {
      await a.owner.patch(`/layouts/${ownLayout}`, { zones: [zone({ content })] }).expect(400);
    }
    await a.owner.post('/playlists', { name: 'X', tenantId: b.tenantId }).expect(400);
  });

  it.each([
    ['owner', 200, true],
    ['admin', 200, true],
    ['editor', 200, true],
    ['viewer', 200, false],
    ['advertiser', 403, false],
  ] as const)('of %s matches the role', async (role, read, manage) => {
    const { tenantId, owner } = await newOwner();
    const client = await harness.member(tenantId, role);
    const media = await harness.readyMedia(tenantId);
    const playlist = await newPlaylist(owner);
    await setItems(owner, playlist, [{ mediaId: media }]);
    const layout = await newLayout(owner);
    await setZones(owner, layout, [zone({ content: { type: 'media', id: media } })]);
    const allowed = (status: number) => (manage ? status : 403);
    for (const path of [`/playlists/${playlist}`, `/layouts/${layout}`]) {
      await client.get(path).expect(read);
      await client.patch(path, { name: 'X' }).expect(allowed(200));
      await client.post(`${path}/publish`).expect(allowed(200));
      await client.delete(path).expect(allowed(204));
    }
    await client.get('/playlists').expect(read);
    await client.get('/layouts').expect(read);
    await client.post('/playlists', { name: 'X' }).expect(allowed(201));
    await client.post('/layouts', { name: 'X', ...PORTRAIT }).expect(allowed(201));
  });
});
