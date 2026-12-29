import { randomUUID } from 'node:crypto';
import type {
  GroupCommand,
  HeartbeatReply,
  Measurements,
  Member,
  OutageSettings,
  Page,
  Player,
  PlayerCommand,
  Playlist,
  ScreenGroup,
} from '@dsignos/contracts';
import { MAX_SCREENSHOT_BYTES } from '@dsignos/contracts';
import { MediaStorage } from '@dsignos/server-kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Uptime } from '../src/uptime.js';
import {
  createOwner,
  detail,
  type Device,
  newPlayer,
  pairDevice,
  pairedPlayer,
} from './support/device.js';
import { bodyOf, type Client, Harness } from './support/harness.js';

let harness: Harness;
beforeAll(async () => {
  harness = await Harness.start();
});
afterAll(() => harness.stop());

const MINUTE = 60_000;
const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE);

const order = (client: Client, id: string, command: object) =>
  client.post(`/players/${id}/commands`, command);
const commandsFor = async (device: Device) =>
  (await bodyOf<HeartbeatReply>(device.beat().expect(200))).commands;

describe('overview', () => {
  it('names what plays, what is wrong and which version the player is on', async () => {
    const { owner, tenantId, id, device } = await pairedPlayer(harness);
    const playlist = await bodyOf<Playlist>(
      owner.post('/playlists', { name: 'Lunch' }).expect(201),
    );
    const playing = { type: 'playlist', id: playlist.id } as const;
    await device.call('get', '/manifest').expect(200);
    await device.beat({ manifestVersion: 1, playing, problem: 'disk_full' }).expect(200);

    const { items } = await bodyOf<Page<Player>>(owner.get('/players').expect(200));
    expect(items[0]).toMatchObject({
      playing: { ...playing, name: 'Lunch' },
      ...{ problem: 'disk_full', manifest: { active: 1, latest: 1 }, heldVersion: null },
    });
    const stored = await harness.db.playerManifest.findFirstOrThrow({ where: { playerId: id } });
    expect(stored.activatedAt).not.toBeNull();

    // A name of another customer never shows, whatever a player claims to be playing.
    const other = await createOwner(harness);
    const foreign = await bodyOf<Playlist>(
      other.owner.post('/playlists', { name: 'Secret' }).expect(201),
    );
    await device.beat({ playing: { type: 'playlist', id: foreign.id } }).expect(200);
    expect((await detail(owner, id)).playing).toMatchObject({ name: null });

    // A player from before sprint 6 only says that something is wrong.
    await device.beat({ state: 'error' }).expect(200);
    expect(await detail(owner, id)).toMatchObject({ playing: null, problem: 'unknown' });

    const event = (result: string, errorCode: string | null) => ({
      ...{ eventId: randomUUID(), manifestVersion: 1, contentType: 'playlist' },
      ...{ contentId: playlist.id, result, errorCode, mediaId: randomUUID() },
      ...{ startedAt: ago(2).toISOString(), endedAt: ago(1).toISOString() },
    });
    const events = [event('completed', null), event('completed', null), event('error', 'decode')];
    await device
      .post('/events/playback', { events })
      .set('Idempotency-Key', randomUUID())
      .expect(200);
    await harness.db.playbackEvent.create({
      data: {
        ...event('completed', null),
        ...{ tenantId, playerId: id, batchId: randomUUID(), startedAt: ago(25 * 60) },
      },
    });
    expect((await detail(owner, id)).playback).toMatchObject({
      completed: 2,
      lastAt: events[1]?.endedAt,
      errors: [{ mediaName: null, errorCode: 'decode' }],
    });
  });

  it('keeps one measurement per five minutes, and shows them in steps', async () => {
    const { owner, tenantId, id, device } = await pairedPlayer(harness);
    const measurements = (query = '') =>
      bodyOf<Measurements>(owner.get(`/players/${id}/measurements${query}`).expect(200));
    expect((await measurements()).points).toEqual([]);

    for (let i = 0; i < 3; i++) await device.beat({ diskFreeBytes: 5_000_000_000 }).expect(200);
    const count = await harness.db.playerMeasurement.count({ where: { playerId: id } });
    expect(count).toBeGreaterThanOrEqual(1);
    expect(count).toBeLessThanOrEqual(2);

    const base = Math.floor(ago(26 * 60).getTime() / (30 * MINUTE)) * 30 * MINUTE;
    await harness.db.playerMeasurement.createMany({
      data: [
        { temperatureC: 61.27, signalPercent: null },
        { temperatureC: 70, signalPercent: null },
      ].map((row, i) => ({
        ...{ tenantId, playerId: id, diskFreeBytes: 9 - i, at: new Date(base + i * 5 * MINUTE) },
        ...row,
      })),
    });
    const day = await measurements();
    expect(day.stepMinutes).toBe(5);
    expect(day.points[0]).toMatchObject({
      ...{ temperatureC: 50, signalPercent: 80, diskFreeBytes: 5_000_000_000 },
    });
    const week = await measurements('?hours=168');
    expect(week.points[0]).toEqual({
      ...{ at: new Date(base).toISOString(), temperatureC: 70 },
      ...{ signalPercent: null, diskFreeBytes: 8 },
    });
    await owner.get(`/players/${id}/measurements?hours=5`).expect(400);
  });

  it('remembers since when a player is online without a break', async () => {
    const { id, device } = await pairedPlayer(harness);
    const since = async () =>
      (await harness.db.player.findFirstOrThrow({ where: { id } })).onlineSince?.getTime();
    await device.beat().expect(200);
    const first = await since();
    await device.beat().expect(200);
    expect(await since()).toBe(first);
    await harness.db.player.update({ where: { id }, data: { lastSeenAt: ago(5) } });
    await device.beat().expect(200);
    expect(await since()).toBeGreaterThan(first ?? Infinity);
  });
});

describe('screenshot', () => {
  const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)]);
  const send = (device: Device, id: string, body = JPEG) =>
    device.call('put', `/commands/${id}/screenshot`).set('Content-Type', 'image/jpeg').send(body);
  async function requested(owner: Client, playerId: string, device: Device): Promise<string> {
    const { id } = await bodyOf<PlayerCommand>(
      order(owner, playerId, { type: 'screenshot' }).expect(201),
    );
    await commandsFor(device);
    return id;
  }

  it('is stored as the answer to a command, and replaces the one before', async () => {
    const { owner, id, device } = await pairedPlayer(harness);
    expect((await detail(owner, id)).screenshot).toBeNull();
    const first = await requested(owner, id, device);
    await send(device, first).expect(204);
    // The answer can get lost, so the player may send it again.
    await send(device, first).expect(204);
    await device.post(`/commands/${first}/ack`, { result: 'done' }).expect(204);
    await send(device, first).expect(409);

    const { screenshot } = await detail(owner, id);
    const picture = await fetch(screenshot?.url ?? '');
    expect(picture.headers.get('content-type')).toBe('image/jpeg');
    expect(Buffer.from(await picture.arrayBuffer()).equals(JPEG)).toBe(true);

    const keyOf = async () =>
      (await harness.db.player.findFirstOrThrow({ where: { id } })).screenshotKey ?? '';
    const storage = harness.app.get(MediaStorage);
    const old = await keyOf();
    await send(device, await requested(owner, id, device)).expect(204);
    const current = await keyOf();
    expect(current).not.toBe(old);
    expect(await storage.sizeOf(old)).toBeNull();
    expect(await storage.sizeOf(current)).toBe(JPEG.length);

    // Another device has another screen.
    await pairDevice(harness, owner, id);
    expect((await detail(owner, id)).screenshot).toBeNull();
    expect(await storage.sizeOf(current)).toBeNull();
  });

  it('goes away together with the player', async () => {
    const { owner, id, device } = await pairedPlayer(harness);
    await send(device, await requested(owner, id, device)).expect(204);
    const { screenshotKey } = await harness.db.player.findFirstOrThrow({ where: { id } });
    await owner.delete(`/players/${id}`).expect(204);
    expect(await harness.app.get(MediaStorage).sizeOf(screenshotKey ?? '')).toBeNull();
  });

  it('is refused without a request, from another player, and when it is no small JPEG', async () => {
    const { owner, id, device } = await pairedPlayer(harness);
    const stranger = await pairedPlayer(harness);
    await send(device, randomUUID()).expect(409);
    const reboot = await bodyOf<PlayerCommand>(order(owner, id, { type: 'reboot' }).expect(201));
    await commandsFor(device);
    await send(device, reboot.id).expect(409);
    const command = await requested(owner, id, device);
    await send(stranger.device, command).expect(409);
    await owner.put(`/players/commands/${command}/screenshot`).expect(401);
    await send(device, command, Buffer.from('<script>alert(1)</script>')).expect(400);
    const tooLarge = Buffer.concat([JPEG, Buffer.alloc(MAX_SCREENSHOT_BYTES)]);
    await send(device, command, tooLarge).expect(413);
    expect((await detail(owner, id)).screenshot).toBeNull();
    await send(device, command).expect(204);
  });
});

describe('volume', () => {
  it('goes along with the command, and only the last choice counts', async () => {
    const { owner, id, device } = await pairedPlayer(harness);
    await order(owner, id, { type: 'set_volume', volume: 80 }).expect(201);
    const last = await bodyOf<PlayerCommand>(
      order(owner, id, { type: 'set_volume', volume: 0 }).expect(201),
    );
    expect(await commandsFor(device)).toEqual([{ id: last.id, type: 'set_volume', volume: 0 }]);
    expect((await detail(owner, id)).commands).toMatchObject([
      { status: 'sent', volume: 0 },
      { status: 'expired', volume: 80 },
    ]);
    for (const wrong of [{}, { volume: 101 }, { volume: -1 }, { volume: 1.5 }]) {
      await order(owner, id, { type: 'set_volume', ...wrong }).expect(400);
    }
    await order(owner, id, { type: 'reboot', volume: 5 }).expect(400);
  });
});

describe('commands for a group', () => {
  it('reach every paired player in it once, each with its own audit entry', async () => {
    const { owner, tenantId } = await createOwner(harness);
    const group = await bodyOf<ScreenGroup>(
      owner.post('/screen-groups', { name: 'Etalage' }).expect(201),
    );
    const send = (command: object) =>
      bodyOf<GroupCommand>(owner.post(`/screen-groups/${group.id}/commands`, command).expect(201));
    expect(await send({ type: 'reboot' })).toEqual({ queued: 0, skipped: 0 });

    const inGroup = { screenGroupId: group.id };
    const [a, b, outside] = [
      await newPlayer(owner, inGroup),
      await newPlayer(owner, inGroup),
      await newPlayer(owner),
    ];
    await newPlayer(owner, inGroup); // Has no device.
    const devices = [
      await pairDevice(harness, owner, a.id),
      await pairDevice(harness, owner, b.id),
      await pairDevice(harness, owner, outside.id),
    ];
    await order(owner, a.id, { type: 'reboot' }).expect(201);
    expect(await send({ type: 'reboot' })).toEqual({ queued: 1, skipped: 2 });
    expect(await send({ type: 'set_volume', volume: 30 })).toEqual({ queued: 2, skipped: 1 });
    const received = [];
    for (const device of devices) {
      received.push((await commandsFor(device)).map(({ type }) => type));
    }
    expect(received).toEqual([['reboot', 'set_volume'], ['reboot', 'set_volume'], []]);

    const audited = await harness.db.auditLog.findMany({
      where: { tenantId, action: 'player.command_requested' },
    });
    expect(audited).toHaveLength(4);
    expect(
      audited.filter(({ metadata }) => JSON.stringify(metadata).includes(group.id)),
    ).toHaveLength(3);
    await owner.post(`/screen-groups/${randomUUID()}/commands`, { type: 'reboot' }).expect(404);
  });

  it('are queued once when two people ask at the same moment', async () => {
    const { owner } = await createOwner(harness);
    const group = await bodyOf<ScreenGroup>(
      owner.post('/screen-groups', { name: 'Toog' }).expect(201),
    );
    for (let i = 0; i < 3; i++) {
      const { id } = await newPlayer(owner, { screenGroupId: group.id });
      await pairDevice(harness, owner, id);
    }
    const send = () =>
      bodyOf<GroupCommand>(
        owner.post(`/screen-groups/${group.id}/commands`, { type: 'refresh' }).expect(201),
      );
    const answers = await Promise.all([send(), send(), send()]);
    expect(answers.reduce((sum, { queued }) => sum + queued, 0)).toBe(3);
  });
});

describe('outage settings', () => {
  const get = (client: Client) =>
    bodyOf<OutageSettings>(client.get('/outage-settings').expect(200));

  it('hold the threshold and who gets mail, and are audited', async () => {
    const { owner, tenantId } = await createOwner(harness);
    const viewer = await harness.member(tenantId, 'viewer');
    const advertiser = await harness.member(tenantId, 'advertiser');
    const before = await get(owner);
    expect(before.offlineAfterMinutes).toBe(10);
    expect(before.members.map(({ userId }) => userId)).toEqual([
      owner.account.id,
      viewer.account.id,
    ]);

    const settings = { offlineAfterMinutes: 30, recipientIds: [viewer.account.id] };
    await owner.put('/outage-settings', settings).expect(200);
    const after = await get(owner);
    expect(after.offlineAfterMinutes).toBe(30);
    expect(after.members.map(({ receivesMail }) => receivesMail)).toEqual([false, true]);
    const audited = await harness.db.auditLog.count({
      where: { tenantId, action: 'outage_settings.changed' },
    });
    expect(audited).toBe(1);

    // Not somebody who cannot see screens, nor a stranger. Then nothing changes at all.
    const stranger = await createOwner(harness);
    for (const id of [advertiser.account.id, stranger.owner.account.id]) {
      const wrong = { offlineAfterMinutes: 5, recipientIds: [id] };
      await owner.put('/outage-settings', wrong).expect(400);
    }
    await owner.put('/outage-settings', { ...settings, offlineAfterMinutes: 1 }).expect(400);
    expect(await get(owner)).toEqual(after);
  });

  it('start with mail for owners, and nobody else', async () => {
    const { owner } = await createOwner(harness);
    const roles = ['owner', 'admin'] as const;
    for (const role of roles) {
      await bodyOf<Member>(
        owner
          .post('/members', { email: `${randomUUID()}@example.test`, displayName: 'New', role })
          .expect(201),
      );
    }
    const { members } = await get(owner);
    expect(members.slice(1).map(({ receivesMail }) => receivesMail)).toEqual([true, false]);
  });

  it('can switch alerts off for one player', async () => {
    const { owner, id } = await pairedPlayer(harness);
    expect((await detail(owner, id)).outageAlerts).toBe(true);
    await owner.patch(`/players/${id}`, { outageAlerts: false }).expect(200);
    expect((await detail(owner, id)).outageAlerts).toBe(false);
  });
});

describe('uptime', () => {
  it('counts from the start of the API, and again after a break', async () => {
    const uptime = harness.app.get(Uptime);
    const row = () => harness.db.serviceUptime.findFirstOrThrow({ where: { service: 'api' } });
    await uptime.beat();
    const { since } = await row();
    await uptime.beat();
    expect((await row()).since).toEqual(since);
    const past = { since: ago(60), seenAt: ago(5) };
    await harness.db.serviceUptime.update({ where: { service: 'api' }, data: past });
    await uptime.beat();
    expect((await row()).since.getTime()).toBeGreaterThan(ago(1).getTime());
  });
});
