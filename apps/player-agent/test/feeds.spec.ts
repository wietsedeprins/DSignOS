import { randomUUID } from 'node:crypto';
import type { AppData } from '@dsignos/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { Device } from './device.js';
import { file } from './fake-cloud.js';

const devices: Device[] = [];
afterEach(async () => {
  for (const device of devices.splice(0)) await device.remove();
});

const appId = randomUUID();
const weather = (temperature: number): AppData => ({
  ...{ type: 'weather', place: 'Gent', attribution: 'A source', days: [] },
  hours: [{ at: '2026-12-29T10:00:00.000Z', temperature, icon: 'rain' }],
});
const issue = (device: Device, temperature: number, issuedAt: string) => {
  device.fake.appData = { apps: { [appId]: weather(temperature) }, issuedAt };
};

/** A player with a weather app, which knows that it is ten degrees. */
async function withWeather(): Promise<Device> {
  const device = await Device.paired();
  devices.push(device);
  device.fake.publish([file('a')], { apps: { [appId]: { type: 'weather', settings: {} } } });
  issue(device, 10, '2026-12-29T10:00:00.000Z');
  // The first round brings the manifest, and the second the data for it.
  await device.round();
  await device.round();
  expect(device.feeds.apps).toEqual({ [appId]: weather(10) });
  return device;
}

describe('data for apps', () => {
  it('is not asked for without an app that needs it', async () => {
    const device = await Device.paired();
    devices.push(device);
    device.fake.publish([file('a')], { apps: { [appId]: { type: 'clock', settings: {} } } });
    await device.round();
    await device.round();
    expect(device.fake.appDataQuestions).toEqual([]);
  });

  it('stays after a restart without a connection', async () => {
    const device = await withWeather();
    await device.fake.stop();
    await device.restart();
    await device.round();
    expect(device.feeds.apps).toEqual({ [appId]: weather(10) });
    await device.fake.start();
  });

  it('is asked for once in a while, and only sent when it changed', async () => {
    const device = await withWeather();
    const asked = device.fake.appDataQuestions.length;
    await device.round();
    expect(device.fake.appDataQuestions).toHaveLength(asked);
    // After a restart it asks at once, and says what it has.
    await device.restart();
    await device.round();
    expect(device.fake.appDataQuestions).toHaveLength(asked + 1);
    expect(device.fake.appDataQuestions.at(-1)).toMatch(/^[0-9a-f]{64}$/);
    expect(device.feeds.apps).toEqual({ [appId]: weather(10) });

    issue(device, 12, '2026-12-29T11:00:00.000Z');
    await device.restart();
    await device.round();
    expect(device.feeds.apps).toEqual({ [appId]: weather(12) });
  });

  it('is asked for in every round with a menu, and skips what is too new', async () => {
    const device = await Device.paired();
    devices.push(device);
    device.fake.publish([file('a')], { apps: { [appId]: { type: 'menu', settings: {} } } });
    const menu = (soldOut: boolean, issuedAt: string) => {
      const product = { name: 'Pils', description: '', prices: [], allergens: null, soldOut };
      const products = [{ ...product, promotions: [] }];
      const data = { type: 'menu', promotions: [], categories: [{ name: 'Bier', products }] };
      const more = { [appId]: data, [randomUUID()]: { type: 'hologram' } };
      device.fake.appData = { apps: {}, more, issuedAt };
      return { [appId]: data };
    };
    const first = menu(false, '2026-12-29T10:00:00.000Z');
    await device.round();
    await device.round();
    expect(device.feeds.apps).toEqual(first);
    const second = menu(true, '2026-12-29T10:00:30.000Z');
    await device.round();
    expect(device.feeds.apps).toEqual(second);
    await device.fake.stop();
    await device.restart();
    expect(device.feeds.apps).toEqual(second);
    await device.fake.start();
  });

  it('is refused when somebody changed it, or when it is older', async () => {
    const device = await withWeather();
    issue(device, 12, '2026-12-29T11:00:00.000Z');
    device.fake.tamperFeeds = (payload) => payload.replace('12', '40');
    await device.restart();
    await device.round();
    expect(device.feeds.apps).toEqual({ [appId]: weather(10) });

    device.fake.tamperFeeds = (payload) => payload;
    issue(device, 8, '2026-12-29T09:00:00.000Z');
    await device.restart();
    await device.round();
    expect(device.feeds.apps).toEqual({ [appId]: weather(10) });
    expect(device.version).toBe(1);
  });

  it('is gone when the device becomes the player of somebody else', async () => {
    const device = await withWeather();
    device.fake.credentials.clear();
    await device.round();
    device.fake.playerId = randomUUID();
    device.fake.manifest = null;
    device.fake.heartbeats = [];
    device.fake.enterCode();
    await device.round();
    expect(device.feeds.apps).toEqual({});
    await device.restart();
    expect(device.feeds.apps).toEqual({});
  });
});
