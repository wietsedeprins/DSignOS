import { randomUUID } from 'node:crypto';
import { type DeviceSettings, PLAIN_DEVICE } from '@dsignos/player-protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Device } from './device.js';
import { file } from './fake-cloud.js';

let device: Device;
beforeEach(async () => {
  device = await Device.paired();
});
afterEach(() => device.remove());

/** By the clock in Brussels. The first of February 2027 is a Monday. */
const at = (local: string) => Date.parse(`2027-02-${local.replace(' ', 'T')}:00.000+01:00`);
const WEEK = [1, 2, 3, 4, 5, 6, 7];
const BAR: DeviceSettings['hours'] = {
  week: [{ weekdays: WEEK, startTime: '10:00', endTime: '01:00' }],
  holidays: 'usual',
  exceptions: [],
};
const evening = { startTime: '20:00', endTime: '23:00', firstDate: null, lastDate: null };
const MATCH = {
  ...{ id: randomUUID(), action: { type: 'input', hdmi: 2 } },
  when: { weekdays: [1], ...evening },
};
const LOUD = {
  ...{ id: randomUUID(), action: { type: 'volume', volume: 80 } },
  when: { weekdays: [1], ...evening },
};

async function follow(settings: Partial<DeviceSettings>): Promise<void> {
  device.fake.publish([file('a')], { device: { ...PLAIN_DEVICE, ...settings } });
  await device.round();
}
const wanted = (time: number, urgency: 'emergency' | 'takeover' | null = null) =>
  device.rules.television(time, urgency).wanted;

describe('the television', () => {
  it('is left alone without opening hours, until somebody asks for something', async () => {
    await follow({});
    const { rules } = device;
    expect(rules.order(at('01 03:00'), null)).toEqual({
      ...{ wanted: 'on', how: 'cec', hdmi: null, controlled: false, revision: 0 },
    });
    rules.switchTv('off', at('01 03:00'));
    expect(rules.order(at('05 03:00'), null)).toMatchObject({
      ...{ wanted: 'off', controlled: true, revision: 1 },
    });
    rules.switchTv(null, at('05 03:00'));
    expect(rules.order(at('05 03:00'), null)).toMatchObject({ wanted: 'on', controlled: true });
  });

  it('follows the opening hours, also after a restart without a connection', async () => {
    await follow({ hours: BAR, tvOff: 'signal' });
    await device.fake.stop();
    await device.restart();
    expect(wanted(at('01 09:59'))).toBe('off');
    expect(wanted(at('01 10:00'))).toBe('on');
    expect(wanted(at('02 00:59'))).toBe('on');
    expect(wanted(at('02 01:00'))).toBe('off');
    expect(device.rules.order(at('02 01:00'), null)).toMatchObject({ how: 'signal' });
    await device.fake.start();
  });

  it('shows another device during a match, also after closing time', async () => {
    const hours = { ...BAR, week: [{ weekdays: WEEK, startTime: '10:00', endTime: '22:00' }] };
    await follow({ hours, moments: [MATCH] });
    expect(device.rules.order(at('01 22:30'), null)).toMatchObject({ wanted: 'input', hdmi: 2 });
    expect(wanted(at('01 23:00'))).toBe('off');
    expect(wanted(at('02 20:30'))).toBe('on');
    // A takeover comes back from the match, but does not open the place.
    expect(wanted(at('01 21:00'), 'takeover')).toBe('on');
    expect(wanted(at('01 22:30'), 'takeover')).toBe('off');
  });

  it('is always on in an emergency', async () => {
    await follow({ hours: BAR, moments: [MATCH] });
    device.rules.switchTv('off', at('01 12:00'));
    expect(wanted(at('01 12:01'), 'emergency')).toBe('on');
    expect(wanted(at('01 04:00'), 'emergency')).toBe('on');
  });

  it('listens to a person until the place opens or closes', async () => {
    await follow({ hours: BAR });
    const { rules } = device;
    rules.switchTv('off', at('01 15:00'));
    await device.restart();
    expect(device.rules.television(at('01 23:59'), null)).toMatchObject({ byHand: true });
    expect(wanted(at('01 23:59'))).toBe('off');
    expect(wanted(at('02 02:00'))).toBe('off');
    expect(wanted(at('02 10:00'))).toBe('on');

    // Also when the device was not there at that moment.
    device.rules.switchTv('off', at('03 15:00'));
    expect(wanted(at('04 15:00'))).toBe('on');
    // Private party.
    device.rules.switchTv('on', at('05 01:30'));
    expect(wanted(at('05 09:00'))).toBe('on');
    expect(device.store.tvByHand).not.toBeNull();
    expect(wanted(at('05 10:00'))).toBe('on');
    expect(device.store.tvByHand).toBeNull();
  });

  it('listens to a person only until the match begins', async () => {
    await follow({ hours: BAR, moments: [MATCH] });
    device.rules.switchTv('off', at('01 15:00'));
    expect(wanted(at('01 19:59'))).toBe('off');
    expect(wanted(at('01 20:00'))).toBe('input');
    device.rules.switchTv('on', at('01 21:00'));
    expect(wanted(at('01 22:59'))).toBe('on');
  });

  it('goes on when a newer server has a kind of moment that it does not know', async () => {
    await follow({ moments: [{ ...MATCH, action: { type: 'dance' } }] });
    expect(wanted(at('01 21:00'))).toBe('on');
  });

  it('forgets everything as the player of somebody else', async () => {
    await follow({ hours: BAR, moments: [LOUD] });
    device.rules.switchTv('off', at('01 15:00'));
    device.store.becomePlayer(randomUUID());
    expect(wanted(at('01 04:00'))).toBe('on');
  });
});

describe('the volume', () => {
  it('changes for a moment, unless somebody chose another one during it', async () => {
    await follow({ moments: [LOUD, { ...LOUD, id: randomUUID(), when: MATCH.when }] });
    const { rules } = device;
    rules.setVolume(30, at('01 12:00'));
    expect([rules.volume(at('01 19:59')), rules.volume(at('01 20:00'))]).toEqual([30, 80]);
    rules.setVolume(55, at('01 21:00'));
    expect(rules.volume(at('01 22:00'))).toBe(55);
    expect(rules.volume(at('01 23:00'))).toBe(55);
    // The next week, the moment counts again.
    expect(rules.volume(at('08 20:00'))).toBe(80);
  });
});

describe('the night', () => {
  const NIGHT = { startTime: '23:30', endTime: '06:00' };
  const quietly = () => device.round({ hurry: false });

  it('brings the large files, while the hours apply at once', async () => {
    await follow({ downloadHours: NIGHT });
    device.time = at('01 15:00');
    device.fake.publish([file('b')], {
      device: { ...PLAIN_DEVICE, downloadHours: NIGHT, hours: BAR },
    });
    const { downloads } = device.fake;
    const before = downloads.length;
    await quietly();
    await quietly();
    expect([device.version, downloads.length]).toEqual([1, before]);
    expect([device.sync.waitsForNight, device.sync.isDownloading]).toEqual([true, false]);
    expect(wanted(at('01 04:00'))).toBe('off');

    device.time = at('01 23:30');
    await quietly();
    expect([device.version, device.sync.waitsForNight]).toEqual([2, false]);
  });

  it('does not hold up what needs no files, or what somebody asks for', async () => {
    const same = file('a');
    device.fake.publish([same], { device: { ...PLAIN_DEVICE, downloadHours: NIGHT } });
    await device.round();
    device.time = at('01 15:00');
    const { device: settings } = device.fake.manifest ?? {};
    device.fake.publish([same], { device: settings });
    await quietly();
    expect(device.version).toBe(2);

    device.fake.publish([file('c')], { device: settings });
    await quietly();
    expect(device.version).toBe(2);
    await device.round();
    expect(device.version).toBe(3);
  });

  it('does not hold up an emergency, or the first content', async () => {
    device.time = at('01 15:00');
    const settings = { ...PLAIN_DEVICE, downloadHours: NIGHT };
    device.fake.publish([file('a')], { device: settings });
    await quietly();
    expect(device.version).toBe(1);
    const { program } = device.fake.publish([file('b')], { device: settings });
    for (const entry of program) entry.level = 'emergency';
    await quietly();
    expect(device.version).toBe(2);
  });

  it('restarts the device once a day', async () => {
    await follow({ restartAt: '23:55' });
    const { rules } = device;
    const [day, minute] = [86_400, 60];
    expect(rules.mustRestart(at('01 23:54'), day, null)).toBe(false);
    expect(rules.mustRestart(at('01 23:55'), 10 * minute, null)).toBe(false);
    expect(rules.mustRestart(at('02 00:10'), day, null)).toBe(false);
    expect(rules.mustRestart(at('02 00:09'), day, 'emergency')).toBe(false);
    expect(rules.mustRestart(at('02 00:09'), day, null)).toBe(true);
    expect(rules.mustRestart(at('02 00:09'), day, null)).toBe(false);
  });
});
