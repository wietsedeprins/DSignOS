import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readdir, readFile, stat, truncate, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { PlaybackEvent } from '@dsignos/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { Device } from './device.js';
import { file } from './fake-cloud.js';

const devices: Device[] = [];
afterEach(async () => {
  for (const device of devices.splice(0)) await device.remove();
});
async function use(starting: Promise<Device>): Promise<Device> {
  const device = await starting;
  devices.push(device);
  return device;
}
const paired = () => use(Device.paired());

const event = (): PlaybackEvent => ({
  ...{ eventId: randomUUID(), manifestVersion: 1, contentType: 'playlist' },
  ...{ contentId: randomUUID(), mediaId: randomUUID(), result: 'completed', errorCode: null },
  ...{ startedAt: '2026-12-29T10:00:00.000Z', endedAt: '2026-12-29T10:00:10.000Z' },
});

describe('pairing', () => {
  it('shows a code until somebody enters it, and keeps the credential private', async () => {
    const device = await use(Device.create());
    expect(device.cloud.pairing).toEqual({ code: null });
    await device.round();
    expect(device.cloud.pairing).toEqual({ code: 'CODE-1' });
    await device.round();
    expect(device.fake.offers).toHaveLength(1);
    device.fake.enterCode();
    await device.round();
    expect(device.cloud.pairing).toBeNull();
    expect(device.store.playerId).toBe(device.fake.playerId);
    const { mode } = await stat(path.join(device.directory, 'state/player.db'));
    expect(mode & 0o077).toBe(0);
  });

  it('notices after a restart that the code was entered in the meantime', async () => {
    const device = await use(Device.create());
    await device.round();
    device.fake.enterCode();
    await device.restart();
    await device.round();
    expect(device.cloud.pairing).toBeNull();
    expect(device.fake.offers).toHaveLength(0);
  });

  it('keeps playing without access, and recovers when the access comes back', async () => {
    const device = await paired();
    device.fake.publish([file('a')]);
    await device.round();
    const credentials = new Set(device.fake.credentials);
    device.fake.credentials.clear();
    await device.round();
    expect(device.cloud.pairing).toEqual({ code: 'CODE-1' });
    expect(device.version).toBe(1);
    device.fake.credentials = credentials;
    await device.round();
    expect(device.cloud.pairing).toBeNull();
  });

  it('takes nothing along when it becomes the player of somebody else', async () => {
    const device = await paired();
    device.fake.publish([file('a')]);
    await device.round();
    await device.round();
    expect(device.fake.heartbeats.at(-1)?.manifestVersion).toBe(1);
    device.store.addEvent(event());
    device.fake.credentials.clear();
    await device.round();
    device.fake.playerId = randomUUID();
    device.fake.manifest = null;
    device.fake.heartbeats = [];
    device.fake.enterCode();
    await device.round();
    expect(device.fake.heartbeats.length).toBeGreaterThan(0);
    expect(device.fake.heartbeats.every((beat) => beat.manifestVersion === null)).toBe(true);
    expect(device.version).toBeUndefined();
    expect(device.fake.events.size).toBe(0);
    await device.restart();
    expect(device.version).toBeUndefined();
  });

  it('renews the credential, also when the first answer after it gets lost', async () => {
    const device = await paired();
    const old = device.store.identity?.credential ?? '';
    device.fake.rotate = true;
    await device.round();
    const renewed = device.store.identity?.credential ?? '';
    expect(renewed).not.toBe(old);
    device.fake.rotate = false;
    // The API never made it valid after all.
    device.fake.credentials.delete(renewed);
    await device.round();
    await device.round();
    expect(device.store.identity?.credential).toBe(old);
    expect(device.cloud.pairing).toBeNull();
  });

  it('corrects a wrong clock with the time of the server', async () => {
    const device = await paired();
    device.fake.clockOffset = 40 * 24 * 3600_000;
    const before = device.fake.heartbeats.length;
    await device.round();
    expect(device.fake.heartbeats).toHaveLength(before + 1);
    expect(Math.abs(device.clock.now() - Date.now() - device.fake.clockOffset)).toBeLessThan(5_000);
  });

  it('asks for the exact time only when it plays in sync', async () => {
    const device = await paired();
    device.fake.clockOffset = 2_000;
    device.fake.publish([file('a')]);
    await device.round();
    expect([device.fake.timeQuestions, device.clock.offsetMs]).toEqual([0, 0]);

    device.fake.publish([file('a')], { sync: { wall: null } });
    // The new manifest is there after this round, and its time after the next one.
    await device.round();
    await device.round();
    const { timeQuestions } = device.fake;
    expect(timeQuestions).toBeGreaterThan(1);
    expect(Math.abs(device.clock.offsetMs - 2_000)).toBeLessThan(100);
    await device.round();
    expect(device.fake.timeQuestions).toBe(timeQuestions);

    device.fake.publish([file('a')]);
    await device.round();
    await device.round();
    expect(device.clock.isPrecise).toBe(false);
  });
});

describe('manifest', () => {
  it('becomes active when every file is there, and plays on without a connection', async () => {
    const device = await paired();
    const [a, b] = [file('a'), file('b')];
    device.fake.publish([a, b]);
    await device.round();
    expect(device.version).toBe(1);
    const stored = await readFile(device.cache.fileOf(a.sha256));
    expect(stored.equals(a.bytes)).toBe(true);

    await device.fake.stop();
    await device.restart();
    await device.round();
    expect(device.version).toBe(1);
    expect(device.cloud.pairing).toBeNull();
    const now = device.sync.program?.at(Date.now());
    expect(now?.content.zones[0]?.items).toMatchObject([
      { url: `/media/${a.sha256}` },
      { url: `/media/${b.sha256}` },
    ]);
  });

  it('stays the old one while a download is incomplete, and then continues that download', async () => {
    const device = await paired();
    device.fake.publish([file('old')]);
    await device.round();

    const big = file('new', 500_000);
    device.fake.publish([file('small'), big]);
    device.fake.onDownload = (response, bytes) => {
      response.writeHead(200, { 'Content-Length': bytes.length });
      if (bytes.length < 500_000) return response.end(bytes);
      response.write(bytes.subarray(0, 200_000), () => setTimeout(() => response.destroy(), 50));
    };
    await device.round();
    expect(device.version).toBe(1);
    expect(await readdir(device.cache.directory)).toContain(`${big.sha256}.part`);
    // The power fails halfway.
    await device.restart();
    expect(device.version).toBe(1);

    device.fake.onDownload = null;
    device.fake.downloads = [];
    await device.round();
    expect(device.version).toBe(2);
    // The small file is not downloaded again, and the big one goes on where it stopped.
    expect(device.fake.downloads).toHaveLength(1);
    expect(device.fake.downloads[0]?.range).toMatch(/^bytes=[1-9]\d*-$/);
  });

  it('never becomes active with a file that has other contents', async () => {
    const device = await paired();
    device.fake.publish([file('old')]);
    await device.round();
    const wanted = file('new');
    device.fake.publish([wanted]);
    for (const wrong of [Buffer.alloc(1_000, 'x'), Buffer.alloc(2_000, 'new')]) {
      device.fake.files.set(wanted.sha256, wrong);
      await device.round();
      expect(device.version).toBe(1);
    }
    expect(await device.cache.has({ sha256: wanted.sha256, sizeBytes: 1_000 })).toBe(false);
    device.fake.files.set(wanted.sha256, wanted.bytes);
    await device.round();
    expect(device.version).toBe(2);
  });

  it('is refused when it was changed, is older, or is for another player', async () => {
    const device = await paired();
    device.fake.publish([file('a')], { version: 5 });
    await device.round();
    expect(device.version).toBe(5);

    device.fake.publish([file('b')]);
    device.fake.tamper = (payload) => payload.replace('"version":6', '"version":7');
    await device.round();
    expect(device.version).toBe(5);
    device.fake.tamper = (payload) => payload;

    device.fake.publish([file('b')], { version: 4 });
    await device.round();
    device.fake.publish([file('b')], { version: 8, playerId: randomUUID() });
    await device.round();
    device.fake.publish([file('b')], { version: 9, timezone: 'Mars/Olympus' });
    await device.round();
    expect(device.version).toBe(5);
    device.fake.publish([file('b')], { version: 10 });
    await device.round();
    expect(device.version).toBe(10);
  });

  it('gives way at once to a newer one, without waiting for its downloads', async () => {
    const device = await paired();
    const slow = file('slow', 500_000);
    device.fake.publish([slow]);
    device.fake.onDownload = (response, bytes) => {
      if (bytes.length === 500_000) response.writeHead(200).write(bytes.subarray(0, 1_000));
      else response.end(bytes);
    };
    await device.cloud.round();
    device.fake.publish([file('urgent')]);
    await device.round();
    expect(device.version).toBe(2);
  });

  it('makes room when the disk is full, and otherwise keeps what it has', async () => {
    const device = await paired();
    const [a, b, c] = [file('a'), file('b'), file('c')];
    for (const it of [a, b]) {
      device.fake.publish([it]);
      await device.round();
    }
    expect((await readdir(device.cache.directory)).sort()).toEqual([a.sha256, b.sha256].sort());
    device.freeBytes = 0;
    device.fake.publish([c]);
    await device.round();
    expect(device.version).toBe(2);
    expect(device.sync.problem).toBe('disk_full');
    expect(await readdir(device.cache.directory)).toEqual([b.sha256]);
    device.freeBytes = 10 ** 12;
    await device.round();
    expect(device.version).toBe(3);
    expect(device.sync.problem).toBeNull();
  });

  it('repairs files that got damaged or lost on the card', async () => {
    const device = await paired();
    const [a, b] = [file('a'), file('b')];
    device.fake.publish([a, b]);
    await device.round();
    const asset = { ...a, sizeBytes: 1_000, mimeType: 'image/png' as const, width: 1, height: 1 };
    await device.sync.recheck(asset);
    expect(await device.cache.has(asset)).toBe(true);
    await writeFile(device.cache.fileOf(a.sha256), Buffer.alloc(1_000, 'z'));
    await device.sync.recheck(asset);
    expect(await device.cache.has(asset)).toBe(false);
    await device.round();
    expect(await readFile(device.cache.fileOf(a.sha256))).toEqual(a.bytes);

    await truncate(device.cache.fileOf(b.sha256), 10);
    await device.restart();
    expect(device.version).toBe(1);
    await device.round();
    expect(await readFile(device.cache.fileOf(b.sha256))).toEqual(b.bytes);
  });

  it('survives a damaged database by asking for a new pairing', async () => {
    const device = await paired();
    const database = path.join(device.directory, 'state/player.db');
    device.store.close();
    await writeFile(database, 'this is no database, but it is long enough to look like one');
    await device.boot();
    expect(device.cloud.pairing).toEqual({ code: null });
    expect(await readdir(path.dirname(database))).toContain('player.db.damaged');
  });
});

describe('commands', () => {
  it('are carried out once, and acknowledged again when that answer gets lost', async () => {
    const device = await paired();
    const refresh = { id: randomUUID(), type: 'refresh' };
    device.fake.commands = [refresh];
    await device.round();
    device.fake.commands = [refresh];
    await device.round();
    expect(device.refreshes).toBe(1);
    expect(device.fake.acknowledged[0]).toEqual({ id: refresh.id, result: 'done' });
    device.fake.commands = [{ id: randomUUID(), type: 'something_new' }];
    await device.round();
    expect(device.fake.acknowledged.at(-1)?.result).toBe('failed');
  });

  it('keep the volume after a restart, but not for another player', async () => {
    const device = await paired();
    expect(device.store.volume).toBe(100);
    device.fake.commands = [{ id: randomUUID(), type: 'set_volume', volume: 0 }];
    await device.round();
    await device.restart();
    expect(device.store.volume).toBe(0);
    expect(device.fake.acknowledged).toMatchObject([{ result: 'done' }]);
    device.store.becomePlayer(randomUUID());
    expect(device.store.volume).toBe(100);
  });

  it('deliver a screenshot, and try again when only the connection failed', async () => {
    const device = await paired();
    const ask = () => {
      const command = { id: randomUUID(), type: 'screenshot' };
      device.fake.commands.push(command);
      return command.id;
    };
    const first = ask();
    const refresh = { id: randomUUID(), type: 'refresh' };
    device.fake.commands.push(refresh);
    device.fake.screenshotStatus = 503;
    await device.round();
    // The other command does not wait for it.
    expect(device.fake.acknowledged).toEqual([{ id: refresh.id, result: 'done' }]);
    device.fake.screenshotStatus = 204;
    await device.round();
    expect(device.fake.screenshots.get(first)).toBe('a picture');
    expect(device.fake.acknowledged.at(-1)).toEqual({ id: first, result: 'done' });

    const refused = ask();
    device.fake.screenshotStatus = 413;
    await device.round();
    expect(device.fake.acknowledged.at(-1)).toEqual({ id: refused, result: 'failed' });
    const silent = ask();
    device.picture = null;
    await device.round();
    expect(device.fake.acknowledged.at(-1)).toEqual({ id: silent, result: 'failed' });
  });

  it('restarts the device once, and only after the acknowledgement', async () => {
    const device = await paired();
    const reboot = { id: randomUUID(), type: 'reboot' };
    // The connection fails between the command and its acknowledgement.
    await device.fake.stop();
    const { credential } = device.store.identity ?? { credential: '' };
    const { Commands } = await import('../src/commands.js');
    const { Api } = await import('../src/api.js');
    const commands = new Commands(device.store, new Api(device.fake.address, device.clock), {
      refresh: () => undefined,
      reboot: () => Promise.resolve(void device.reboots++),
      setVolume: () => undefined,
      switchTv: () => undefined,
      screenshot: () => Promise.reject(new Error('Not asked')),
    });
    await expect(commands.handle(credential, [reboot])).rejects.toThrow();
    expect(device.reboots).toBe(0);
    await device.fake.start();
    await device.restart();
    await device.round();
    expect(device.reboots).toBe(1);
    await device.restart();
    await device.round();
    expect(device.reboots).toBe(1);
  });
});

describe('playback log', () => {
  it('waits on disk without a connection, and arrives once', async () => {
    const device = await paired();
    await device.fake.stop();
    const events = Array.from({ length: 250 }, event);
    for (const it of [...events, ...events.slice(0, 5)]) device.store.addEvent(it);
    await device.round();
    await device.restart();
    expect(device.store.countEvents()).toBe(250);
    await device.fake.start();
    await device.round();
    expect([...device.fake.events.keys()]).toEqual(events.map(({ eventId }) => eventId));
    expect(device.store.countEvents()).toBe(0);
  });

  it('is not held up by one event that the server refuses', async () => {
    const device = await paired();
    const events = Array.from({ length: 20 }, event);
    events.forEach((it) => device.store.addEvent(it));
    const wrong = events[7]?.eventId ?? '';
    device.fake.refusedEvents.add(wrong);
    await device.round();
    expect(device.fake.events.size).toBe(19);
    expect(device.fake.events.has(wrong)).toBe(false);
    expect(device.store.countEvents()).toBe(0);
  });
});

it('tells when something has changed', async () => {
  const device = await paired();
  device.fake.publish([file('a')]);
  const changed = once(device.sync, 'change');
  await device.round();
  await changed;
});
