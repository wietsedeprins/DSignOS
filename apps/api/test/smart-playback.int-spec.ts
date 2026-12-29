import type {
  Layout,
  Page,
  Player,
  Playlist,
  PlaylistDetail,
  Schedule,
  ScheduleDetail,
  Usage,
} from '@dsignos/contracts';
import { assetsOf } from '@dsignos/player-protocol';
import { addDays, toLocal } from '@dsignos/scheduling';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bodyOf, type Client, Harness } from './support/harness.js';
import { mediaWithFile, pairedScreen } from './support/screen.js';

let harness: Harness;
beforeAll(async () => {
  harness = await Harness.start();
});
afterAll(() => harness.stop());

const BRUSSELS = 'Europe/Brussels';
const today = () => toLocal(new Date(), BRUSSELS).slice(0, 10);
const EVENING = {
  ...{ weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '17:00', endTime: '19:00' },
  ...{ firstDate: null, lastDate: null },
};

async function newOwner() {
  const tenantId = await harness.createTenant();
  return { tenantId, owner: await harness.member(tenantId, 'owner') };
}

const newPlaylist = async (client: Client, name = 'Lunch') =>
  (await bodyOf<Playlist>(client.post('/playlists', { name }).expect(201))).id;

const save = (client: Client, id: string, changes: object) =>
  bodyOf<PlaylistDetail>(client.patch(`/playlists/${id}`, changes).expect(200));

/** A published playlist with these items. */
async function published(client: Client, items: object[], changes: object = {}): Promise<string> {
  const id = await newPlaylist(client);
  await save(client, id, { items, ...changes });
  await client.post(`/playlists/${id}/publish`).expect(200);
  return id;
}

const ZONE = { name: 'Zone', x: 0, y: 0, width: 960, height: 1080, fit: 'cover' };

async function newLayout(client: Client, contents: object[]): Promise<string> {
  const { id } = await bodyOf<Layout>(
    client.post('/layouts', { name: 'Half', width: 1920, height: 1080 }).expect(201),
  );
  const zones = contents.map((content) => ({ ...ZONE, content }));
  await client.patch(`/layouts/${id}`, { zones }).expect(200);
  return id;
}

async function publishedLayout(client: Client, contents: object[]): Promise<string> {
  const id = await newLayout(client, contents);
  await client.post(`/layouts/${id}/publish`).expect(200);
  return id;
}

const setDefault = (client: Client, type: 'playlist' | 'layout', id: string) =>
  client.put('/default-content', { scope: { type: 'tenant' }, content: { type, id } }).expect(200);

describe('items of a playlist', () => {
  it('can be another playlist, a layout or a tag, each with its own limits', async () => {
    const { tenantId, owner } = await newOwner();
    const image = await harness.readyMedia(tenantId, { tags: ['kerst'] });
    await harness.readyMedia(tenantId, { tags: ['kerst'], archivedAt: new Date() });
    const inner = await published(owner, [{ mediaId: image }]);
    const layout = await publishedLayout(owner, [{ type: 'media', id: image }]);
    const id = await newPlaylist(owner);
    const items = [
      { mediaId: image, when: EVENING, screenTags: ['Raam ', 'raam'] },
      { playlistId: inner },
      { layoutId: layout },
      { tag: 'Kerst', durationMs: 5_000 },
    ];
    const saved = await save(owner, id, { items, shuffle: true, transition: 'fade' });
    expect(saved).toMatchObject({
      ...{ itemCount: 4, totalMs: 40_000, shuffle: true, transition: 'fade' },
      items: [
        { media: { id: image }, when: EVENING, screenTags: ['raam'], playsMs: 10_000 },
        { playlist: { id: inner, name: 'Lunch' }, when: null, playsMs: 0 },
        { layout: { id: layout, name: 'Half' }, playsMs: 30_000 },
        { tag: { name: 'kerst', count: 1 }, durationMs: 5_000, playsMs: 0 },
      ],
    });
    const done = await bodyOf<PlaylistDetail>(owner.post(`/playlists/${id}/publish`).expect(200));
    expect(done).toMatchObject({ hasChanges: false, published: { version: 1 } });
    expect((await save(owner, id, { items })).hasChanges).toBe(false);
    expect((await save(owner, id, { transition: 'slide' })).hasChanges).toBe(true);
    expect((await save(owner, id, { transition: 'fade', shuffle: false })).hasChanges).toBe(true);
  });

  it('keep what they refer to from being deleted, but not media that only has the tag', async () => {
    const { tenantId, owner } = await newOwner();
    const [image, tagged] = [
      await harness.readyMedia(tenantId),
      await harness.readyMedia(tenantId, { tags: ['kerst'] }),
    ];
    const inner = await published(owner, [{ mediaId: image }]);
    const layout = await publishedLayout(owner, [{ type: 'media', id: image }]);
    const items = [{ playlistId: inner }, { layoutId: layout }, { tag: 'kerst' }];
    const outer = await published(owner, items);
    await owner.delete(`/playlists/${inner}`).expect(409);
    await owner.delete(`/layouts/${layout}`).expect(409);
    await owner.delete(`/media/${tagged}`).expect(204);
    const { usedIn } = await bodyOf<{ usedIn: Usage[] }>(owner.get(`/playlists/${inner}`));
    expect(usedIn).toEqual([{ type: 'playlist', id: outer, name: 'Lunch' }]);

    // Screens still show it until the change is published.
    await save(owner, outer, { items: [{ mediaId: image }] });
    await owner.delete(`/playlists/${inner}`).expect(409);
    await owner.post(`/playlists/${outer}/publish`).expect(200);
    await owner.delete(`/playlists/${inner}`).expect(204);
    await owner.delete(`/layouts/${layout}`).expect(204);
  });

  it('must be published themselves first', async () => {
    const { tenantId, owner } = await newOwner();
    const image = await harness.readyMedia(tenantId);
    const inner = await newPlaylist(owner);
    await save(owner, inner, { items: [{ mediaId: image }] });
    const outer = await newPlaylist(owner);
    await save(owner, outer, { items: [{ playlistId: inner }] });
    await owner.post(`/playlists/${outer}/publish`).expect(409);
    await owner.post(`/playlists/${inner}/publish`).expect(200);
    await owner.post(`/playlists/${outer}/publish`).expect(200);
  });

  it('cannot go round, or put a layout in a layout', async () => {
    const { tenantId, owner } = await newOwner();
    const image = await harness.readyMedia(tenantId);
    const a = await published(owner, [{ mediaId: image }]);
    const b = await published(owner, [{ playlistId: a }]);
    const refused = async (path: string, body: object, code: string) =>
      expect(await bodyOf(owner.patch(path, body).expect(409))).toMatchObject({ error: { code } });
    await refused(`/playlists/${a}`, { items: [{ playlistId: a }] }, 'PLAYLIST_LOOP');
    await refused(`/playlists/${a}`, { items: [{ playlistId: b }] }, 'PLAYLIST_LOOP');
    // The published version of b still holds a, whatever its draft says.
    await save(owner, b, { items: [{ mediaId: image }] });
    await refused(`/playlists/${a}`, { items: [{ playlistId: b }] }, 'PLAYLIST_LOOP');

    const layout = await publishedLayout(owner, [{ type: 'playlist', id: a }]);
    await refused(`/playlists/${a}`, { items: [{ layoutId: layout }] }, 'LAYOUT_IN_LAYOUT');
    const c = await published(owner, [{ layoutId: layout }]);
    const other = await newLayout(owner, []);
    const zones = [{ ...ZONE, content: { type: 'playlist', id: c } }];
    await refused(`/layouts/${other}`, { zones }, 'LAYOUT_IN_LAYOUT');
  });

  it('cannot go round when two people save at the same moment', async () => {
    const { tenantId, owner } = await newOwner();
    const image = await harness.readyMedia(tenantId);
    const [a, b] = [
      await published(owner, [{ mediaId: image }]),
      await published(owner, [{ mediaId: image }]),
    ];
    const results = await Promise.all([
      owner.patch(`/playlists/${a}`, { items: [{ playlistId: b }] }),
      owner.patch(`/playlists/${b}`, { items: [{ playlistId: a }] }),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
  });

  it('stop at the border of a tenant', async () => {
    const theirs = await newOwner();
    const image = await harness.readyMedia(theirs.tenantId, { tags: ['kerst'] });
    const playlist = await published(theirs.owner, [{ mediaId: image }]);
    const layout = await publishedLayout(theirs.owner, [{ type: 'media', id: image }]);

    const { tenantId, owner, current } = await pairedScreen(harness);
    const mine = await newPlaylist(owner);
    for (const item of [{ playlistId: playlist }, { layoutId: layout }]) {
      await owner.patch(`/playlists/${mine}`, { items: [item] }).expect(400);
    }
    // The same tag at another customer has nothing to do with it.
    const saved = await save(owner, mine, { items: [{ tag: 'kerst' }] });
    expect(saved.items[0]?.tag).toEqual({ name: 'kerst', count: 0 });
    await owner.post(`/playlists/${mine}/publish`).expect(200);
    await setDefault(owner, 'playlist', mine);
    expect(assetsOf(await current())).toEqual([]);

    const viewer = await harness.member(tenantId, 'viewer');
    await viewer.patch(`/playlists/${mine}`, { shuffle: true }).expect(403);
  });
});

describe('what a screen gets', () => {
  it('follows a tag at once, and brings along everything that is inside', async () => {
    const { tenantId, owner, current } = await pairedScreen(harness);
    const media = (data: object) => mediaWithFile(harness, tenantId, data);
    const [b, a] = [
      await media({ name: 'B', tags: ['kerst'] }),
      await media({ name: 'A', tags: ['kerst'] }),
    ];
    const inLayout = await media({});
    const inner = await published(owner, [{ tag: 'kerst', durationMs: 5_000 }]);
    const layout = await publishedLayout(owner, [{ type: 'media', id: inLayout.id }]);
    const items = [{ layoutId: layout }, { playlistId: inner, when: EVENING }];
    const outer = await published(owner, items, { shuffle: true, transition: 'slide' });
    await setDefault(owner, 'playlist', outer);

    const manifest = await current();
    expect(manifest.playlists[outer]).toEqual({
      ...{ schemaVersion: 1, items: [], shuffle: true, transition: 'slide' },
      more: [
        {
          ...{ at: 0, when: [], screenTags: [] },
          content: { type: 'layout', layoutId: layout, durationMs: 30_000 },
        },
        {
          ...{ at: 1, when: [EVENING], screenTags: [] },
          content: { type: 'playlist', playlistId: inner },
        },
      ],
    });
    // By name, and in the old list, so that older players show it too.
    expect(manifest.playlists[inner]?.items).toMatchObject([
      { mediaId: a.id, durationMs: 5_000 },
      { mediaId: b.id, durationMs: 5_000 },
    ]);
    expect(manifest.playlists[inner]?.more).toBeUndefined();
    expect(Object.keys(manifest.layouts)).toEqual([layout]);
    expect(Object.keys(manifest.downloads)).toHaveLength(3);

    await owner.patch(`/media/${a.id}`, { tags: [] }).expect(200);
    const next = await current();
    expect(next.version).toBe(manifest.version + 1);
    expect(next.playlists[inner]?.items).toMatchObject([{ mediaId: b.id }]);
  });

  it('leaves out what is for screens with another tag, or over', async () => {
    const { tenantId, owner, playerId, current } = await pairedScreen(harness);
    const media = await mediaWithFile(harness, tenantId);
    const over = { ...EVENING, lastDate: addDays(today(), -2) };
    // It can go on after midnight, so it stays for a day.
    const ending = { ...EVENING, lastDate: addDays(today(), -1) };
    const playlist = await published(owner, [
      { mediaId: media.id, screenTags: ['raam', 'toog'], durationMs: 1_000 },
      { mediaId: media.id, when: over, durationMs: 2_000 },
      { mediaId: media.id, when: ending, durationMs: 3_000 },
      { mediaId: media.id, durationMs: 4_000 },
    ]);
    await setDefault(owner, 'playlist', playlist);
    const lengths = async () => {
      const { items, more = [] } = (await current()).playlists[playlist]!;
      return [
        items.map(({ durationMs }) => durationMs),
        more.map(({ content }) => ('durationMs' in content ? content.durationMs : null)),
      ];
    };
    expect(await lengths()).toEqual([[4_000], [3_000]]);
    const tagged = await bodyOf<Player>(
      owner.patch(`/players/${playerId}`, { tags: [' Raam'] }).expect(200),
    );
    expect(tagged.tags).toEqual(['raam']);
    expect(await lengths()).toEqual([[1_000, 4_000], [3_000]]);
  });

  it('respects the days and hours of a file wherever it is used, without publishing', async () => {
    const { tenantId, owner, current } = await pairedScreen(harness);
    const [limited, plain] = [
      await mediaWithFile(harness, tenantId, { tags: ['kerst'] }),
      await mediaWithFile(harness, tenantId),
    ];
    const playlist = await published(owner, [
      { mediaId: limited.id, when: { ...EVENING, endTime: '18:00' } },
      { tag: 'kerst' },
      { mediaId: plain.id },
    ]);
    const layout = await publishedLayout(owner, [
      { type: 'media', id: limited.id },
      { type: 'app', id: await harness.newApp(owner) },
      { type: 'playlist', id: playlist },
    ]);
    await setDefault(owner, 'layout', layout);
    const before = await current();
    expect(before.layouts[layout]?.limitedZones).toBeUndefined();

    const saved = await bodyOf<{ when: object }>(
      owner.patch(`/media/${limited.id}`, { when: EVENING }).expect(200),
    );
    expect(saved.when).toEqual(EVENING);
    const after = await current();
    expect(after.layouts[layout]).toMatchObject({
      zones: [{ content: { playlistId: playlist } }],
      appZones: [{ at: 0 }],
      limitedZones: [{ at: 0, media: { mediaId: limited.id }, when: [EVENING] }],
    });
    expect(after.playlists[playlist]).toMatchObject({
      items: [{ mediaId: plain.id }],
      more: [{ when: [{ ...EVENING, endTime: '18:00' }, EVENING] }, { when: [EVENING] }],
    });

    const lastDate = addDays(today(), -2);
    await owner.patch(`/media/${limited.id}`, { when: { ...EVENING, lastDate } }).expect(200);
    expect(Object.keys((await current()).downloads)).toEqual([plain.sha256]);
    await owner.patch(`/media/${limited.id}`, { when: null }).expect(200);
    const { playlists, layouts } = await current();
    expect({ playlists, layouts }).toEqual({
      ...{ playlists: before.playlists, layouts: before.layouts },
    });
  });

  it('keeps everything inside when it goes back to an earlier version', async () => {
    const { tenantId, owner, playerId, current } = await pairedScreen(harness);
    const media = await mediaWithFile(harness, tenantId);
    const inner = await published(owner, [{ mediaId: media.id }]);
    const layout = await publishedLayout(owner, [{ type: 'playlist', id: inner }]);
    const outer = await published(owner, [{ layoutId: layout }]);
    await setDefault(owner, 'playlist', outer);
    const { version, playlists, layouts } = await current();
    const other = await published(owner, [{ mediaId: media.id }]);
    await setDefault(owner, 'playlist', other);
    await current();
    await owner.post(`/players/${playerId}/rollback`, { version }).expect(204);
    expect(await current()).toMatchObject({ playlists, layouts });
    await owner.delete(`/media/${media.id}`).expect(409);
  });
});

describe('planning', () => {
  /** A screen, and content for it. */
  async function setUp() {
    const screen = await pairedScreen(harness);
    const media = await mediaWithFile(harness, screen.tenantId);
    const playlist = await published(screen.owner, [{ mediaId: media.id }]);
    const plan = (changes: object) => ({
      ...{ name: 'Actie', content: { type: 'playlist', id: playlist }, timezone: BRUSSELS },
      ...{ start: '2031-01-31T10:00', end: '2031-01-31T12:00' },
      targets: [{ type: 'player', id: screen.playerId }],
      ...changes,
    });
    return { ...screen, playlist, plan };
  }

  it('repeats every month and year, and tells players the dates themselves', async () => {
    const { owner, plan, playerId, current } = await setUp();
    const recurrence = { monthly: 'date', until: null };
    // The first of last month, so that both this month and the next ones are there.
    const start = `${today().slice(0, 8)}01`;
    const saved = await bodyOf<ScheduleDetail>(
      owner
        .post('/schedules', plan({ start: `${start}T00:00`, end: `${start}T23:59`, recurrence }))
        .expect(201),
    );
    expect(saved).toMatchObject({ recurrence, finished: false });

    const { program } = await current();
    expect(program.length).toBeGreaterThanOrEqual(13);
    expect(new Set(program.map(({ id }) => id))).toEqual(new Set([saved.id]));
    for (const { rule } of program) {
      expect(rule?.recurrence).toBeNull();
      expect(toLocal(new Date(rule!.startsAt), BRUSSELS)).toMatch(/-01T00:00$/);
    }

    const yearly = { yearly: true, until: '2033-12-31' };
    const long = { start: '2031-12-01T00:00', end: '2032-01-07T00:00', recurrence: yearly };
    const year = await bodyOf<Schedule>(owner.patch(`/schedules/${saved.id}`, long).expect(200));
    expect(year.recurrence).toEqual(yearly);
    const calendar = async (from: string, to: string) =>
      bodyOf<object[]>(
        owner.get(`/schedules/calendar?from=${from}&to=${to}&playerId=${playerId}`).expect(200),
      );
    // The last one began in December 2033.
    const inJanuary = await calendar('2034-01-05T00:00:00Z', '2034-01-06T00:00:00Z');
    expect(inJanuary).toMatchObject([{ startsAt: '2033-11-30T23:00:00.000Z' }]);
    expect(await calendar('2035-01-05T00:00:00Z', '2035-01-06T00:00:00Z')).toEqual([]);
  });

  it('refuses a repetition that makes no sense', async () => {
    const { owner, plan } = await setUp();
    const refuse = (changes: object) => owner.post('/schedules', plan(changes)).expect(400);
    await refuse({ recurrence: { monthly: 'weekday', until: null } });
    await refuse({ recurrence: { monthly: 'date', until: null }, end: '2031-03-02T10:00' });
    await refuse({ recurrence: { yearly: true, until: null }, end: '2032-02-02T10:00' });
    await refuse({ recurrence: { yearly: false, until: null } });
    await refuse({ recurrence: { yearly: true, weekdays: [1], until: null } });
    await refuse({ level: 'takeover', recurrence: { weekdays: [1], until: null } });
  });

  it('lets an editor take over a screen, also one that was put back, but not end an emergency', async () => {
    const { tenantId, owner, plan, playerId, playlist, current } = await setUp();
    await setDefault(owner, 'playlist', playlist);
    const { version } = await current();
    const editor = await harness.member(tenantId, 'editor');
    const now = { start: '2026-01-01T00:00', end: null };
    const takeover = await bodyOf<Schedule>(
      editor.post('/schedules', plan({ ...now, level: 'takeover' })).expect(201),
    );
    const found = async () => (await current()).program.filter(({ id }) => id === takeover.id);
    // Older players know no takeover, but they do know priorities.
    expect(await found()).toMatchObject([{ level: 'scheduled', priority: 4 }]);
    const range = `from=${new Date().toISOString()}&to=${new Date(Date.now() + 60_000).toISOString()}`;
    const plays = await bodyOf<object[]>(owner.get(`/players/${playerId}/program?${range}`));
    expect(plays).toMatchObject([{ playing: { level: 'takeover', scheduleId: takeover.id } }]);

    await owner.post(`/players/${playerId}/rollback`, { version }).expect(204);
    expect(await found()).toHaveLength(1);
    await editor.patch(`/schedules/${takeover.id}`, { enabled: false }).expect(200);
    expect(await found()).toEqual([]);
    await editor.post('/schedules', plan({ ...now, level: 'emergency' })).expect(403);

    const viewer = await harness.member(tenantId, 'viewer');
    await viewer.patch(`/schedules/${takeover.id}`, { enabled: true }).expect(403);
    const list = await bodyOf<Page<Schedule>>(owner.get('/schedules').expect(200));
    expect(list.items).toMatchObject([{ level: 'takeover', enabled: false }]);
  });
});
