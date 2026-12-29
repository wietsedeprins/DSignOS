import { randomUUID } from 'node:crypto';
import type {
  MediaDetail,
  PairingOffer,
  PlaybackEvent,
  Player,
  PlayerDetail,
  PlayerVersion,
  Playlist,
} from '@dsignos/contracts';
import { assetsOf, type ManifestReply, openManifest } from '@dsignos/player-protocol';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bodyOf, type Client, Harness } from './support/harness.js';

let harness: Harness;
beforeAll(async () => {
  harness = await Harness.start();
});
afterAll(() => harness.stop());

const ZONE = { name: 'Zone', x: 0, y: 0, width: 960, height: 1080, fit: 'cover' };

/** A customer with one screen, and the device behind it. */
async function setUp() {
  const tenantId = await harness.createTenant();
  const owner = await harness.member(tenantId, 'owner');
  const player = await bodyOf<Player>(owner.post('/players', { name: 'Toog' }).expect(201));
  const offer = await bodyOf<PairingOffer>(
    harness.client().post('/players/pairing-codes').expect(201),
  );
  await owner.post(`/players/${player.id}/pair`, { code: offer.code }).expect(200);
  const call = (method: 'get' | 'post', path: string) =>
    request(harness.app.getHttpServer())
      [method](`/api/v1/players${path}`)
      .set('Authorization', `Bearer ${offer.credential}`);

  /** Null when nothing is newer than `have`. */
  const manifest = async (have?: number) => {
    const query = have === undefined ? '' : `?have=${have}`;
    const reply = await bodyOf<ManifestReply>(call('get', `/manifest${query}`).expect(200));
    if (!reply.manifest) return null;
    const { downloads, ...signed } = reply.manifest;
    return { ...openManifest(signed, offer.manifestKey), downloads };
  };
  const current = async () => {
    const found = await manifest();
    if (!found) throw new Error('No manifest');
    return found;
  };
  return { tenantId, owner, playerId: player.id, call, manifest, current };
}

async function media(tenantId: string): Promise<{ id: string; sha256: string }> {
  const id = await harness.readyMedia(tenantId);
  const { sha256 } = await harness.db.mediaAsset.findUniqueOrThrow({ where: { id } });
  await harness.db.mediaFile.create({
    data: {
      ...{ tenantId, assetId: id, kind: 'original', objectKey: `media/${tenantId}/${id}/original` },
      ...{ mimeType: 'image/png', sizeBytes: 100, sha256: sha256 ?? '', width: 1920, height: 1080 },
    },
  });
  return { id, sha256: sha256 ?? '' };
}

async function publish(client: Client, id: string, mediaIds: string[]): Promise<void> {
  const items = mediaIds.map((mediaId) => ({ mediaId }));
  await client.patch(`/playlists/${id}`, { items }).expect(200);
  await client.post(`/playlists/${id}/publish`).expect(200);
}

async function newPlaylist(client: Client, mediaIds: string[]): Promise<string> {
  const { id } = await bodyOf<Playlist>(client.post('/playlists', { name: 'Menu' }).expect(201));
  await publish(client, id, mediaIds);
  return id;
}

const setDefault = (client: Client, content: object | null) =>
  client.put('/default-content', { scope: { type: 'tenant' }, content }).expect(200);

describe('manifest', () => {
  it('holds everything the screen may show, with an address for every file', async () => {
    const { tenantId, owner, playerId, current } = await setUp();
    expect(await current()).toMatchObject({
      ...{ playerId, version: 1, timezone: 'Europe/Brussels' },
      ...{ program: [], playlists: {}, layouts: {}, downloads: {} },
    });

    const [inPlaylist, inLayout] = [await media(tenantId), await media(tenantId)];
    const playlist = await newPlaylist(owner, [inPlaylist.id]);
    const layout = await bodyOf<{ id: string }>(
      owner.post('/layouts', { name: 'Half', orientation: 'landscape' }).expect(201),
    );
    const zones = [
      { ...ZONE, content: { type: 'playlist', id: playlist } },
      { ...ZONE, x: 960, content: { type: 'media', id: inLayout.id } },
    ];
    await owner.patch(`/layouts/${layout.id}`, { zones }).expect(200);
    await owner.post(`/layouts/${layout.id}/publish`).expect(200);
    const plan = {
      ...{ name: 'Lunch', timezone: 'Europe/Brussels' },
      ...{ start: '2031-01-01T11:30', end: '2031-01-01T14:00' },
      content: { type: 'layout', id: layout.id },
      recurrence: { weekdays: [1, 2], until: null },
      targets: [{ type: 'player', id: playerId }],
    };
    await owner.post('/schedules', plan).expect(201);
    // What is over, or switched off, does not go along.
    const past = { start: '2025-01-01T11:30', end: '2025-01-01T14:00', recurrence: null };
    await owner.post('/schedules', { ...plan, ...past }).expect(201);
    await owner.post('/schedules', { ...plan, enabled: false }).expect(201);

    const manifest = await current();
    expect(manifest.program).toEqual([
      expect.objectContaining({
        level: 'scheduled',
        content: { type: 'layout', id: layout.id },
        rule: {
          timezone: 'Europe/Brussels',
          startsAt: '2031-01-01T10:30:00.000Z',
          endsAt: '2031-01-01T13:00:00.000Z',
          recurrence: { weekdays: [1, 2], until: null },
        },
      }),
    ]);
    // The layout names the playlist by id. The manifest brings it along.
    expect(Object.keys(manifest.playlists)).toEqual([playlist]);
    const hashes = [inPlaylist.sha256, inLayout.sha256].sort();
    expect(
      assetsOf(manifest)
        .map(({ sha256 }) => sha256)
        .sort(),
    ).toEqual(hashes);
    expect(Object.keys(manifest.downloads).sort()).toEqual(hashes);
    expect(manifest.downloads[inPlaylist.sha256]).toContain(`media/${tenantId}/${inPlaylist.id}`);
  });

  it('gets a new version only when something changes on this screen', async () => {
    const { tenantId, owner, manifest, current } = await setUp();
    const [a, b] = [await media(tenantId), await media(tenantId)];
    const playlist = await newPlaylist(owner, [a.id]);
    await setDefault(owner, { type: 'playlist', id: playlist });
    const { version } = await current();
    expect(await manifest(version)).toBeNull();
    expect((await current()).version).toBe(version);

    // Neither a draft nor a playlist that this screen does not show.
    const items = [{ mediaId: b.id }];
    await owner.patch(`/playlists/${playlist}`, { items }).expect(200);
    await newPlaylist(owner, [b.id]);
    expect(await manifest(version)).toBeNull();

    await owner.post(`/playlists/${playlist}/publish`).expect(200);
    expect((await manifest(version))?.version).toBe(version + 1);
    await setDefault(owner, null);
    expect(await manifest(version + 1)).toMatchObject({ version: version + 2, program: [] });
  });

  it('goes past the version of a player that is ahead, as after restoring a back-up', async () => {
    const { manifest } = await setUp();
    expect((await manifest(40))?.version).toBe(41);
    expect(await manifest(41)).toBeNull();
  });

  it('gives one version to simultaneous requests, and keeps a limited history', async () => {
    const { playerId, current, manifest } = await setUp();
    const versions = await Promise.all([current(), current(), current()]);
    expect(versions.map(({ version }) => version)).toEqual([1, 1, 1]);
    for (let have = 2; have < 50; have += 2) await manifest(have);
    const kept = await harness.db.playerManifest.findMany({ where: { playerId } });
    expect(kept.length).toBeLessThanOrEqual(20);
  });

  it('is only for the player itself, and never shows another customer', async () => {
    const [a, b] = [await setUp(), await setUp()];
    const playlist = await newPlaylist(a.owner, [(await media(a.tenantId)).id]);
    await setDefault(a.owner, { type: 'playlist', id: playlist });
    expect((await a.current()).program).toHaveLength(1);
    expect(await b.current()).toMatchObject({ playerId: b.playerId, program: [], downloads: {} });
    await a.owner.get('/players/manifest').expect(401);
    await harness.client().get('/players/manifest').expect(401);
    await a.owner.delete(`/players/${a.playerId}/credential`).expect(204);
    await a.call('get', '/manifest').expect(401);
    await b.call('get', '/manifest?have=0').expect(400);
  });
});

describe('going back to an earlier version', () => {
  /** A screen that showed `first`, and shows `second` now. */
  async function changed() {
    const setup = await setUp();
    const { tenantId, owner, playerId, current } = setup;
    const [first, second] = [await media(tenantId), await media(tenantId)];
    const playlist = await newPlaylist(owner, [first.id]);
    await setDefault(owner, { type: 'playlist', id: playlist });
    const { version: good } = await current();
    await publish(owner, playlist, [second.id]);
    const { version: bad } = await current();
    const rollBack = (version = good) => owner.post(`/players/${playerId}/rollback`, { version });
    const shown = async () => assetsOf(await current()).map(({ mediaId }) => mediaId);
    const held = async () =>
      (await bodyOf<PlayerDetail>(owner.get(`/players/${playerId}`).expect(200))).heldVersion;
    return { ...setup, first, second, playlist, good, bad, rollBack, shown, held };
  }

  it('shows the old contents under a new number, until that is ended', async () => {
    const { tenantId, owner, playerId, ...rest } = await changed();
    const { first, second, playlist, good, bad, rollBack, shown, held, current, manifest } = rest;
    expect(await shown()).toEqual([second.id]);
    await rollBack().expect(204);
    expect(await held()).toBe(good);
    // Higher than before, or the player would refuse it.
    expect((await manifest(bad))?.version).toBe(bad + 1);
    expect(await shown()).toEqual([first.id]);

    // What is published in the meantime waits.
    const third = await media(tenantId);
    await publish(owner, playlist, [third.id]);
    expect(await shown()).toEqual([first.id]);
    expect((await current()).version).toBe(bad + 1);

    await owner.delete(`/players/${playerId}/rollback`).expect(204);
    await owner.delete(`/players/${playerId}/rollback`).expect(204);
    expect(await held()).toBeNull();
    expect(await shown()).toEqual([third.id]);

    const versions = await bodyOf<PlayerVersion[]>(
      owner.get(`/players/${playerId}/versions`).expect(200),
    );
    expect(versions.map(({ version }) => version)).toEqual([bad + 2, bad + 1, bad, good]);
    expect(versions[0]).toMatchObject({ contents: ['Menu'], activatedAt: null });
    const audited = await harness.db.auditLog.findMany({
      where: { tenantId, action: { startsWith: 'player.roll' } },
      orderBy: { createdAt: 'asc' },
    });
    expect(audited).toMatchObject([
      { action: 'player.rolled_back', metadata: { version: good } },
      { action: 'player.rollback_ended' },
    ]);
  });

  it('never holds back an emergency, and never repeats an old one', async () => {
    const { tenantId, owner, playerId, first, rollBack, shown, current } = await changed();
    const alarm = await media(tenantId);
    const playlist = await newPlaylist(owner, [alarm.id]);
    const start = () =>
      bodyOf<{ id: string }>(
        owner
          .post('/schedules', {
            ...{ name: 'Brand', content: { type: 'playlist', id: playlist } },
            ...{ level: 'emergency', timezone: 'Europe/Brussels', start: '2026-01-01T00:00' },
            ...{ end: null, recurrence: null, targets: [{ type: 'player', id: playerId }] },
          })
          .expect(201),
      );
    const { id } = await start();
    const { version: during } = await current();
    await owner.delete(`/schedules/${id}`).expect(204);

    await rollBack(during).expect(204);
    expect(await shown()).not.toContain(alarm.id);
    await rollBack().expect(204);
    expect(await shown()).toEqual([first.id]);
    await start();
    expect((await shown()).sort()).toEqual([first.id, alarm.id].sort());
  });

  it('keeps the media of the old version, and needs it', async () => {
    const { owner, playerId, first, rollBack, bad, second, playlist } = await changed();
    await rollBack().expect(204);
    await owner.delete(`/media/${first.id}`).expect(409);
    const { usedIn } = await bodyOf<MediaDetail>(owner.get(`/media/${first.id}`).expect(200));
    expect(usedIn).toEqual([{ type: 'player', id: playerId, name: 'Toog' }]);
    await owner.delete(`/players/${playerId}/rollback`).expect(204);
    await owner.delete(`/media/${first.id}`).expect(204);
    await rollBack().expect(400);

    await rollBack(bad).expect(204);
    await publish(owner, playlist, [second.id]);
    await rollBack(99).expect(404);
    await rollBack(0).expect(400);
  });

  it('refuses a version without anything to show', async () => {
    const { owner, playerId, current } = await setUp();
    const { version } = await current();
    await owner.post(`/players/${playerId}/rollback`, { version }).expect(409);
  });
});

describe('playback events', () => {
  const event = (changes: Partial<PlaybackEvent> = {}): PlaybackEvent => ({
    ...{ eventId: randomUUID(), manifestVersion: 3, contentType: 'playlist' },
    ...{ contentId: randomUUID(), mediaId: randomUUID() },
    ...{ startedAt: '2026-12-29T10:00:00.000Z', endedAt: '2026-12-29T10:00:10.000Z' },
    ...{ result: 'completed', errorCode: null },
    ...changes,
  });
  type Setup = Awaited<ReturnType<typeof setUp>>;
  const send = ({ call }: Setup, events: PlaybackEvent[], key: string = randomUUID()) =>
    call('post', '/events/playback').set('Idempotency-Key', key).send({ events });

  it('are stored once, also when they are sent again', async () => {
    const setup = await setUp();
    const [first, second] = [event(), event({ result: 'error', errorCode: 'decode' })];
    await send(setup, [first]).expect(200, { stored: 1 });
    await send(setup, [first, second]).expect(200, { stored: 1 });
    const { tenantId, playerId } = setup;
    const rows = await harness.db.playbackEvent.findMany({ where: { tenantId } });
    expect(rows).toHaveLength(2);
    expect(rows).toContainEqual(
      expect.objectContaining({ playerId, eventId: second.eventId, errorCode: 'decode' }),
    );
  });

  it('belong to the player that sends them, whatever ids others use', async () => {
    const [a, b] = [await setUp(), await setUp()];
    const same = event();
    await send(a, [same]).expect(200, { stored: 1 });
    await send(b, [same]).expect(200, { stored: 1 });
    expect(await harness.db.playbackEvent.count({ where: { tenantId: a.tenantId } })).toBe(1);
    await a.owner.post('/players/events/playback', { events: [same] }).expect(401);
  });

  it('are checked, and need an Idempotency-Key', async () => {
    const setup = await setUp();
    await setup
      .call('post', '/events/playback')
      .send({ events: [event()] })
      .expect(400);
    await send(setup, [event()], 'no uuid').expect(400);
    await send(setup, []).expect(400);
    await send(setup, [event({ endedAt: '2026-12-29T09:59:59.000Z' })]).expect(400);
    const future = '2040-01-01T00:00:00.000Z';
    await send(setup, [event({ startedAt: future, endedAt: future })]).expect(400);
  });
});
