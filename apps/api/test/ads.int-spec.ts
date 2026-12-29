import { randomUUID } from 'node:crypto';
import type {
  AdPlacement,
  Advertiser,
  CampaignDetail,
  PairingOffer,
  PlaybackEvent,
  Player,
  Playlist,
  PlaylistDetail,
  Report,
  SaveBooking,
} from '@dsignos/contracts';
import {
  assetsOf,
  type Manifest,
  type ManifestAd,
  type ManifestReply,
  openManifest,
} from '@dsignos/player-protocol';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bodyOf, type Client, Harness } from './support/harness.js';

let harness: Harness;
beforeAll(async () => {
  harness = await Harness.start();
});
afterAll(() => harness.stop());

const DAY = 24 * 60 * 60_000;
const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

async function image(tenantId: string, data: object = {}): Promise<string> {
  const id = await harness.readyMedia(tenantId, data);
  const { sha256 } = await harness.db.mediaAsset.findUniqueOrThrow({ where: { id } });
  await harness.db.mediaFile.create({
    data: {
      ...{ tenantId, assetId: id, kind: 'original', objectKey: `media/${tenantId}/${id}/original` },
      ...{ mimeType: 'image/png', sizeBytes: 100, sha256: sha256 ?? '', width: 1920, height: 1080 },
    },
  });
  return id;
}

/** Another device on this player when it has one already. */
async function pair(owner: Client, playerId: string) {
  const offer = await bodyOf<PairingOffer>(
    harness.client().post('/players/pairing-codes').expect(201),
  );
  await owner.post(`/players/${playerId}/pair`, { code: offer.code }).expect(200);
  const call = (method: 'get' | 'post', path: string) =>
    request(harness.app.getHttpServer())
      [method](`/api/v1/players${path}`)
      .set('Authorization', `Bearer ${offer.credential}`);
  const manifest = async (): Promise<Manifest> => {
    const { manifest } = await bodyOf<ManifestReply>(call('get', '/manifest').expect(200));
    if (!manifest) throw new Error('No manifest');
    return openManifest(manifest, offer.manifestKey);
  };
  const played = async (
    ad: Pick<ManifestAd, 'id' | 'campaignId' | 'creatives'>,
    count = 1,
    changes: Partial<PlaybackEvent> = {},
  ) => {
    const { creativeId = '', mediaId = '' } = ad.creatives[0] ?? {};
    const events = Array.from({ length: count }, () => ({
      ...{ eventId: randomUUID(), manifestVersion: 1, contentType: 'playlist' as const },
      ...{ contentId: randomUUID(), mediaId, result: 'completed' as const, errorCode: null },
      startedAt: new Date(Date.now() - 20_000).toISOString(),
      endedAt: new Date(Date.now() - 10_000).toISOString(),
      ad: { bookingId: ad.id, campaignId: ad.campaignId, creativeId },
      ...changes,
    }));
    const reply = await bodyOf<{ stored: number }>(
      call('post', '/events/playback')
        .set('Idempotency-Key', randomUUID())
        .send({ events })
        .expect(200),
    );
    return { events, stored: reply.stored };
  };
  return { id: playerId, call, manifest, played, ads: async () => (await manifest()).ads ?? [] };
}

async function newScreen(owner: Client, name = 'Toog') {
  const { id } = await bodyOf<Player>(owner.post('/players', { name }).expect(201));
  return pair(owner, id);
}

/** A customer with a screen that shows a playlist, with one place for advertisements in it. */
async function setUp() {
  const tenantId = await harness.createTenant();
  const owner = await harness.member(tenantId, 'owner');
  const screen = await newScreen(owner);
  const placement = await bodyOf<AdPlacement>(
    owner
      .post('/ad-placements', { name: 'Tussen', orientation: 'landscape', durationMs: 10_000 })
      .expect(201),
  );
  const { id: playlistId } = await bodyOf<Playlist>(
    owner.post('/playlists', { name: 'Menu' }).expect(201),
  );
  const own = await image(tenantId);
  const items = [{ mediaId: own }, { placementId: placement.id }];
  await owner.patch(`/playlists/${playlistId}`, { items }).expect(200);
  await owner.post(`/playlists/${playlistId}/publish`).expect(200);
  const content = { type: 'playlist', id: playlistId };
  await owner.put('/default-content', { scope: { type: 'tenant' }, content }).expect(200);

  const booking = (changes: Partial<SaveBooking> = {}): SaveBooking => ({
    placementId: placement.id,
    targets: [{ type: 'player', id: screen.id }],
    ...{ timezone: 'Europe/Brussels', firstDate: day(-2), lastDate: day(9) },
    ...{ weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '00:00', endTime: '00:00' },
    ...{ maxPlays: null, maxPlaysPerDay: null },
    ...changes,
  });
  const campaign = async (client: Client = owner, changes: Partial<SaveBooking> = {}) => {
    const name = randomUUID();
    const advertiser = await bodyOf<Advertiser>(client.post('/advertisers', { name }).expect(201));
    const input = { name: 'Zomer', advertiserId: advertiser.id };
    const { id } = await bodyOf<CampaignDetail>(client.post('/ad-campaigns', input).expect(201));
    const mediaId = await image(tenantId);
    await client.post(`/ad-campaigns/${id}/creatives`, { mediaId }).expect(201);
    const detail = await bodyOf<CampaignDetail>(
      client.post(`/ad-campaigns/${id}/bookings`, booking(changes)).expect(201),
    );
    const { creatives, bookings } = detail;
    return {
      ...{ id, mediaId, advertiserId: advertiser.id },
      creativeId: creatives[0]?.id ?? '',
      bookingId: bookings[0]?.id ?? '',
    };
  };
  const step = (id: string, body: object) => owner.post(`/ad-campaigns/${id}/steps`, body);
  const judge = (id: string, creativeId: string, body: object = { status: 'approved' }) =>
    owner.put(`/ad-campaigns/${id}/creatives/${creativeId}/status`, body);
  /** Booked and approved, so that it plays. */
  const running = async (changes: Partial<SaveBooking> = {}) => {
    const made = await campaign(owner, changes);
    await judge(made.id, made.creativeId).expect(200);
    await step(made.id, { step: 'approve' }).expect(200);
    return made;
  };
  return {
    ...{ tenantId, owner, screen, placement, playlistId, own },
    ...{ booking, campaign, step, judge, running },
  };
}

describe('approval', () => {
  it('comes for the campaign, the advertiser and each image before a screen gets it', async () => {
    const { tenantId, owner, screen, campaign, step, judge } = await setUp();
    const editor = await harness.member(tenantId, 'editor');
    const { id, creativeId, advertiserId, mediaId } = await campaign(editor);
    expect(await screen.ads()).toEqual([]);

    await editor.post(`/ad-campaigns/${id}/steps`, { step: 'submit' }).expect(200);
    await editor.post(`/ad-campaigns/${id}/steps`, { step: 'approve' }).expect(403);
    const verdict = { status: 'approved' };
    await editor.put(`/ad-campaigns/${id}/creatives/${creativeId}/status`, verdict).expect(403);
    await editor.put(`/advertisers/${advertiserId}/status`, verdict).expect(403);

    const approved = await bodyOf<CampaignDetail>(step(id, { step: 'approve' }).expect(200));
    expect(approved.warnings).toEqual([
      { type: 'advertiser_not_approved' },
      { type: 'no_approved_creative' },
    ]);
    expect(await screen.ads()).toEqual([]);
    await judge(id, creativeId).expect(200);
    expect(await screen.ads()).toEqual([]);
    await owner.put(`/advertisers/${advertiserId}/status`, verdict).expect(204);

    const manifest = await screen.manifest();
    expect(manifest.ads).toEqual([
      expect.objectContaining({
        ...{ campaignId: id, maxPlaysPerDay: null, share: null },
        creatives: [expect.objectContaining({ creativeId, mediaId, durationMs: 10_000 })],
      }),
    ]);
    // The file comes along, so that it plays without a connection.
    expect(assetsOf(manifest).map((asset) => asset.mediaId)).toContain(mediaId);
    // Every other player reads the playlist as if there were no advertisements.
    expect(Object.values(manifest.playlists)[0]).toMatchObject({
      items: [{ durationMs: 10_000 }],
      adSlots: [{ before: 1 }],
    });
  });

  it('can be taken back at every one of them', async () => {
    const { owner, screen, running, step, judge } = await setUp();
    const { id, creativeId, advertiserId } = await running();
    const shows = async (count: number) => expect(await screen.ads()).toHaveLength(count);
    await shows(1);
    await step(id, { step: 'pause' }).expect(200);
    await shows(0);
    await step(id, { step: 'resume' }).expect(200);
    await shows(1);
    await judge(id, creativeId, { status: 'rejected', reason: 'Onleesbaar' }).expect(200);
    await shows(0);
    await judge(id, creativeId).expect(200);
    await shows(1);
    await owner.put(`/advertisers/${advertiserId}/status`, { status: 'blocked' }).expect(204);
    await shows(0);
  });

  it('is asked again for a new image, and for a booking that changes while it is judged', async () => {
    const { tenantId, owner, screen, campaign, running, step, booking } = await setUp();
    const { id, creativeId, bookingId } = await running();
    const mediaId = await image(tenantId);
    await owner.post(`/ad-campaigns/${id}/creatives`, { mediaId }).expect(201);
    await owner.post(`/ad-campaigns/${id}/creatives`, { mediaId }).expect(409);
    const [ad] = await screen.ads();
    expect(ad?.creatives.map((it) => it.creativeId)).toEqual([creativeId]);
    const editor = await harness.member(tenantId, 'editor');
    await editor.put(`/ad-campaigns/${id}/bookings/${bookingId}`, booking()).expect(403);
    await editor.delete(`/ad-campaigns/${id}/bookings/${bookingId}`).expect(403);

    const other = await campaign();
    await step(other.id, { step: 'submit' }).expect(200);
    const path = `/ad-campaigns/${other.id}/bookings/${other.bookingId}`;
    const changed = await bodyOf<CampaignDetail>(editor.put(path, booking()).expect(200));
    expect(changed.status).toBe('draft');
  });

  it('needs something to approve, and knows only some steps', async () => {
    const { owner, campaign, step } = await setUp();
    const { id, bookingId } = await campaign();
    await step(id, { step: 'pause' }).expect(409);
    await step(id, { step: 'reject' }).expect(400);
    await owner.delete(`/ad-campaigns/${id}/bookings/${bookingId}`).expect(204);
    await step(id, { step: 'approve' }).expect(409);
  });

  it('is never given by somebody from the platform', async () => {
    const { tenantId, campaign, screen } = await setUp();
    const { id, creativeId } = await campaign();
    const admin = await harness.staff('platform_admin');
    const reason = 'Helpt met een campagne';
    await admin.post('/platform/support-sessions', { tenantId, reason }).expect(201);
    const support = admin.inTenant(tenantId);
    await support.get(`/ad-campaigns/${id}`).expect(200);
    await support.post(`/ad-campaigns/${id}/steps`, { step: 'approve' }).expect(403);
    const path = `/ad-campaigns/${id}/creatives/${creativeId}/status`;
    await support.put(path, { status: 'approved' }).expect(403);
    expect(await screen.ads()).toEqual([]);
  });
});

describe('a booking', () => {
  it('only reaches the screens that were booked, with the hours that were booked', async () => {
    const { owner, screen, running, booking } = await setUp();
    const other = await newScreen(owner, 'Terras');
    const { id, bookingId } = await running({
      ...{ weekdays: [5, 1, 5], startTime: '22:00', endTime: '02:00', maxPlaysPerDay: 6 },
      ...{ firstDate: '2031-01-01', lastDate: '2031-01-31' },
    });
    expect(await other.ads()).toEqual([]);
    expect(await screen.ads()).toEqual([
      expect.objectContaining({
        maxPlaysPerDay: 6,
        rule: {
          timezone: 'Europe/Brussels',
          startsAt: '2031-01-01T21:00:00.000Z',
          endsAt: '2031-01-02T01:00:00.000Z',
          recurrence: { weekdays: [1, 5], until: '2031-01-31' },
        },
      }),
    ]);
    const group = await bodyOf<{ id: string }>(
      owner.post('/screen-groups', { name: 'Buiten' }).expect(201),
    );
    await owner.patch(`/players/${other.id}`, { screenGroupId: group.id }).expect(200);
    const targets = [{ type: 'screen_group' as const, id: group.id }];
    await owner.put(`/ad-campaigns/${id}/bookings/${bookingId}`, booking({ targets })).expect(200);
    expect(await screen.ads()).toEqual([]);
    expect(await other.ads()).toHaveLength(1);
  });

  it('is gone from the manifest when it is over', async () => {
    const { owner, screen, running } = await setUp();
    const { id } = await running({ firstDate: day(-9), lastDate: day(-2) });
    expect(await screen.ads()).toEqual([]);
    const { phase } = await bodyOf<CampaignDetail>(owner.get(`/ad-campaigns/${id}`).expect(200));
    expect(phase).toBe('completed');
  });

  it('leaves out an image that does not fit the place, and says so', async () => {
    const { tenantId, owner, screen, running, judge, placement } = await setUp();
    const { id } = await running();
    const film = { mimeType: 'video/mp4', durationMs: 30_000, name: 'Film' };
    const portrait = { name: 'Staand', width: 1080, height: 1920 };
    for (const data of [film, portrait]) {
      const mediaId = await image(tenantId, data);
      const { creatives } = await bodyOf<CampaignDetail>(
        owner.post(`/ad-campaigns/${id}/creatives`, { mediaId }).expect(201),
      );
      await judge(id, creatives.at(-1)?.id ?? '').expect(200);
    }
    const { warnings } = await bodyOf<CampaignDetail>(owner.get(`/ad-campaigns/${id}`));
    expect(warnings).toEqual([
      { type: 'misfit', creative: 'Film', placement: placement.name, reason: 'too_long' },
      { type: 'misfit', creative: 'Staand', placement: placement.name, reason: 'orientation' },
    ]);
    expect((await screen.ads())[0]?.creatives).toHaveLength(1);
  });

  it('is checked', async () => {
    const { owner, campaign, booking, screen } = await setUp();
    const { id } = await campaign();
    const save = (changes: object) =>
      owner.post(`/ad-campaigns/${id}/bookings`, { ...booking(), ...changes });
    await save({ firstDate: day(3), lastDate: day(1) }).expect(400);
    await save({ lastDate: day(900) }).expect(400);
    await save({ startTime: '25:00' }).expect(400);
    await save({ maxPlays: 0 }).expect(400);
    await save({ targets: [] }).expect(400);
    await save({ targets: [{ type: 'player', id: randomUUID() }] }).expect(400);
    await save({ placementId: randomUUID() }).expect(400);
    await save({ targets: [booking().targets[0], { type: 'player', id: screen.id }] }).expect(400);
  });

  it('divides its plays over the screens, so that these cannot go past them offline', async () => {
    const { owner, screen, running, booking } = await setUp();
    const other = await newScreen(owner, 'Terras');
    const targets = [screen, other].map(({ id }) => ({ type: 'player' as const, id }));
    const { id, bookingId } = await running({ targets, maxPlays: 101 });
    const share = async ({ ads }: typeof screen) => (await ads())[0]?.share;

    // Alone at first. It has played ten times when the second one comes.
    expect(await share(screen)).toMatchObject({ plays: 101, played: 0 });
    const [ad] = await screen.ads();
    if (!ad) throw new Error('No advertisement');
    await screen.played(ad, 10);
    const { version } = await screen.manifest();
    expect(await share(other)).toMatchObject({ played: 0 });
    const shares = [await share(screen), await share(other)];
    expect(shares[0]?.played).toBe(10);
    expect((shares[0]?.plays ?? 0) + (shares[1]?.plays ?? 0)).toBe(101);
    expect(Math.abs((shares[0]?.plays ?? 0) - 10 - (shares[1]?.plays ?? 0))).toBeLessThanOrEqual(1);

    // Playing changes nothing, because every other share is a new manifest.
    const settled = (await screen.manifest()).version;
    expect(settled).toBe(version + 1);
    await screen.played(ad, 5);
    expect((await screen.manifest()).version).toBe(settled);

    // The second one is no longer booked, so the first gets everything that is left.
    const alone = booking({ maxPlays: 101 });
    const path = `/ad-campaigns/${id}/bookings/${bookingId}`;
    await owner.put(path, alone).expect(200);
    expect(await share(screen)).toMatchObject({ plays: 101, played: 15 });
    await owner.put(path, { ...alone, maxPlays: 50 }).expect(200);
    expect(await share(screen)).toMatchObject({ plays: 50, played: 15 });
    // Also below what has been played already.
    await owner.put(path, { ...alone, maxPlays: 12 }).expect(200);
    expect(await share(screen)).toMatchObject({ plays: 15, played: 15 });
  });

  it('gives a replaced device what is left', async () => {
    const { owner, screen, running } = await setUp();
    await running({ maxPlays: 40 });
    const [ad] = await screen.ads();
    if (!ad) throw new Error('No advertisement');
    await screen.played(ad, 7);
    const device = await pair(owner, screen.id);
    expect((await device.ads())[0]?.share).toMatchObject({ plays: 40, played: 7 });
  });

  it('gives simultaneous screens together no more than what was booked', async () => {
    const { owner, screen, running } = await setUp();
    const others = await Promise.all(['A', 'B', 'C'].map((name) => newScreen(owner, name)));
    const screens = [screen, ...others];
    const targets = screens.map(({ id }) => ({ type: 'player' as const, id }));
    await running({ targets, maxPlays: 10 });
    await Promise.all(screens.map((it) => it.ads()));
    const shares = await Promise.all(screens.map(async (it) => (await it.ads())[0]?.share?.plays));
    expect(shares.toSorted()).toEqual([2, 2, 3, 3]);
  });
});

describe('advertisements around other content', () => {
  it('always come from what is booked now, also on a screen that was put back', async () => {
    const { tenantId, owner, screen, playlistId, placement, running, step } = await setUp();
    const { id } = await running();
    const { version } = await screen.manifest();
    const items = [{ mediaId: await image(tenantId) }, { placementId: placement.id }];
    await owner.patch(`/playlists/${playlistId}`, { items }).expect(200);
    await owner.post(`/playlists/${playlistId}/publish`).expect(200);
    await screen.manifest();
    await owner.post(`/players/${screen.id}/rollback`, { version }).expect(204);
    expect(await screen.ads()).toHaveLength(1);
    await step(id, { step: 'pause' }).expect(200);
    expect(await screen.ads()).toEqual([]);
  });

  it('need content of the customer itself in the same playlist', async () => {
    const { owner, placement } = await setUp();
    const { id } = await bodyOf<Playlist>(owner.post('/playlists', { name: 'Leeg' }).expect(201));
    const items = [{ placementId: placement.id }];
    const saved = await bodyOf<PlaylistDetail>(
      owner.patch(`/playlists/${id}`, { items }).expect(200),
    );
    expect(saved.items).toEqual([
      {
        ...{ media: null, app: null, playlist: null, layout: null, tag: null },
        ...{ durationMs: null, playsMs: 0, when: null, screenTags: [] },
        placement: { id: placement.id, name: placement.name, durationMs: 10_000 },
      },
    ]);
    await owner.post(`/playlists/${id}/publish`).expect(409);
    const unknown = [{ placementId: randomUUID() }];
    await owner.patch(`/playlists/${id}`, { items: unknown }).expect(400);
  });

  it('keep the media, places and advertisers that they need', async () => {
    const { owner, placement, campaign, running, screen, step } = await setUp();
    const { id, mediaId, advertiserId, creativeId, bookingId } = await running();
    await owner.delete(`/media/${mediaId}`).expect(409);
    await owner.delete(`/ad-placements/${placement.id}`).expect(409);
    await owner.delete(`/advertisers/${advertiserId}`).expect(409);
    await owner.delete(`/ad-campaigns/${id}`).expect(409);
    const [ad] = await screen.ads();
    if (!ad) throw new Error('No advertisement');
    await screen.played(ad);
    await step(id, { step: 'pause' }).expect(200);
    for (const path of ['', `/creatives/${creativeId}`, `/bookings/${bookingId}`]) {
      await owner.delete(`/ad-campaigns/${id}${path}`).expect(409);
    }
    const unplayed = await campaign();
    await owner.delete(`/ad-campaigns/${unplayed.id}`).expect(204);
    await owner.delete(`/advertisers/${unplayed.advertiserId}`).expect(204);
    await owner.delete(`/media/${unplayed.mediaId}`).expect(204);
  });
});

describe('proof of play', () => {
  const report = (client: Client, query = '') =>
    bodyOf<Report>(
      client.get(`/reports/proof-of-play?from=${day(-1)}&to=${day(1)}${query}`).expect(200),
    );

  it('counts what was shown from start to end, once', async () => {
    const { owner, screen, running } = await setUp();
    const { id, creativeId, bookingId } = await running({ maxPlays: 100 });
    const [ad] = await screen.ads();
    if (!ad) throw new Error('No advertisement');
    const { events } = await screen.played(ad, 3);
    const again = { events };
    await screen
      .call('post', '/events/playback')
      .set('Idempotency-Key', randomUUID())
      .send(again)
      .expect(200, { stored: 0 });
    await screen.played(ad, 1, { result: 'interrupted' });
    await screen.played(ad, 1, { result: 'error', errorCode: 'decode' });

    const counts = { plays: 3, interrupted: 1, failed: 1, playedMs: 30_000 };
    expect(await report(owner)).toEqual({
      ...{ timezone: 'Europe/Brussels', totals: counts },
      rows: [{ id, name: 'Zomer', ...counts }],
    });
    const rowsBy = async (group: string) => (await report(owner, `&groupBy=${group}`)).rows;
    expect(await rowsBy('creative')).toEqual([{ id: creativeId, name: 'Menu', ...counts }]);
    expect(await rowsBy('screen')).toEqual([{ id: screen.id, name: 'Toog', ...counts }]);
    expect(await rowsBy('location')).toEqual([{ id: null, name: null, ...counts }]);
    expect(await rowsBy('day')).toHaveLength(1);
    const detail = await bodyOf<CampaignDetail>(owner.get(`/ad-campaigns/${id}`));
    expect(detail).toMatchObject({ plays: 3, bookedPlays: 100, phase: 'active' });
    expect(detail.bookings).toMatchObject([{ id: bookingId, plays: 3, screenCount: 1 }]);
    expect(detail.creatives).toMatchObject([{ plays: 3 }]);
  });

  it('stays with the location where it was shown', async () => {
    const { owner, screen, running } = await setUp();
    await running();
    const newLocation = async (name: string) =>
      bodyOf<{ id: string }>(
        owner.post('/locations', { name, timezone: 'Europe/Brussels' }).expect(201),
      );
    const [gent, brugge] = [await newLocation('Gent'), await newLocation('Brugge')];
    const [ad] = await screen.ads();
    if (!ad) throw new Error('No advertisement');
    await owner.patch(`/players/${screen.id}`, { locationId: gent.id }).expect(200);
    await screen.played(ad, 2);
    await owner.patch(`/players/${screen.id}`, { locationId: brugge.id }).expect(200);
    await screen.played(ad, 1);
    const { rows } = await report(owner, '&groupBy=location');
    expect(rows).toMatchObject([
      { name: 'Brugge', plays: 1 },
      { name: 'Gent', plays: 2 },
    ]);
  });

  it('can be exported, and leaves out what is not an advertisement', async () => {
    const { owner, screen, running, own } = await setUp();
    const { id } = await running();
    const [ad] = await screen.ads();
    if (!ad) throw new Error('No advertisement');
    await screen.played(ad, 2);
    await screen.played(ad, 5, { ad: undefined, mediaId: own });
    const path = `/reports/proof-of-play/export?from=${day(-1)}&to=${day(1)}&campaignId=${id}`;
    const { text, headers } = await owner.get(path).expect(200);
    expect(headers['content-type']).toBe('text/csv; charset=utf-8');
    const [, line, ...rest] = text.trimEnd().split('\r\n');
    expect(line).toMatch(/;Zomer;;Menu;Toog;;2;0;0;20$/);
    expect(rest).toEqual([]);
  });

  it('asks for a sensible period', async () => {
    const { owner } = await setUp();
    const get = (query: string) => owner.get(`/reports/proof-of-play?${query}`);
    await get('from=2026-01-02&to=2026-01-01').expect(400);
    await get('from=2020-01-01&to=2026-01-01').expect(400);
    await get('from=2026-01-01').expect(400);
    await get(`from=2026-01-01&to=2026-01-02&campaignId=${randomUUID()}`).expect(404);
  });
});

describe('another customer', () => {
  it('cannot see, use or change anything of it', async () => {
    const [a, b] = [await setUp(), await setUp()];
    const made = await a.running();
    const [ad] = await a.screen.ads();
    if (!ad) throw new Error('No advertisement');
    await a.screen.played(ad);
    const { owner } = b;
    const list = async (path: string) =>
      (await bodyOf<{ items: { id: string }[] }>(owner.get(path).expect(200))).items;
    expect(await list('/advertisers')).toEqual([]);
    expect(await list('/ad-campaigns')).toEqual([]);
    expect((await list('/ad-placements')).map(({ id }) => id)).toEqual([b.placement.id]);

    const campaign = `/ad-campaigns/${made.id}`;
    const { mediaId } = await b.campaign();
    await owner.get(campaign).expect(404);
    await owner.patch(campaign, { name: 'x' }).expect(404);
    await owner.delete(campaign).expect(404);
    await owner.post(`${campaign}/steps`, { step: 'pause' }).expect(404);
    await owner.post(`${campaign}/creatives`, { mediaId }).expect(404);
    await owner.post(`${campaign}/bookings`, b.booking()).expect(404);
    await owner.put(`${campaign}/bookings/${made.bookingId}`, b.booking()).expect(404);
    await owner.delete(`${campaign}/bookings/${made.bookingId}`).expect(404);
    const verdict = { status: 'approved' };
    await owner.put(`${campaign}/creatives/${made.creativeId}/status`, verdict).expect(404);
    await owner.delete(`${campaign}/creatives/${made.creativeId}`).expect(404);
    await owner.patch(`/advertisers/${made.advertiserId}`, { name: 'x' }).expect(404);
    await owner.put(`/advertisers/${made.advertiserId}/status`, verdict).expect(404);
    await owner.delete(`/advertisers/${made.advertiserId}`).expect(404);
    await owner.patch(`/ad-placements/${a.placement.id}`, { name: 'x' }).expect(404);
    await owner.delete(`/ad-placements/${a.placement.id}`).expect(404);

    // Nor put something of the other in its own campaign or playlist.
    const own = await b.campaign();
    const input = { name: 'x', advertiserId: made.advertiserId };
    await owner.post('/ad-campaigns', input).expect(400);
    const theirs = { mediaId: made.mediaId };
    await owner.post(`/ad-campaigns/${own.id}/creatives`, theirs).expect(400);
    const bookings = `/ad-campaigns/${own.id}/bookings`;
    await owner.post(bookings, b.booking({ placementId: a.placement.id })).expect(400);
    await owner.post(bookings, b.booking({ targets: a.booking().targets })).expect(400);
    const items = [{ placementId: a.placement.id }];
    await owner.patch(`/playlists/${b.playlistId}`, { items }).expect(400);

    const period = `from=${day(-1)}&to=${day(1)}`;
    const { totals } = await bodyOf<Report>(owner.get(`/reports/proof-of-play?${period}`));
    expect(totals.plays).toBe(0);
    const query = `${period}&campaignId=${made.id}`;
    await owner.get(`/reports/proof-of-play/export?${query}`).expect(404);
    // A player that names a booking of another customer only fills in its own report.
    await b.screen.played(ad);
    const after = await bodyOf<Report>(a.owner.get(`/reports/proof-of-play?${period}`));
    expect(after.totals.plays).toBe(1);
  });

  it('nor can a viewer or a person without membership change anything', async () => {
    const { tenantId, campaign, booking } = await setUp();
    const { id } = await campaign();
    const viewer = await harness.member(tenantId, 'viewer');
    await viewer.get(`/ad-campaigns/${id}`).expect(200);
    await viewer.post(`/ad-campaigns/${id}/bookings`, booking()).expect(403);
    await viewer.post('/advertisers', { name: 'x' }).expect(403);
    await viewer.post('/ad-placements', { name: 'x' }).expect(403);
    const stranger = await harness.member(await harness.createTenant(), 'owner');
    await stranger.inTenant(tenantId).get('/ad-campaigns').expect(403);
  });
});
