import type { TvOrder } from '@dsignos/player-protocol';
import { describe, expect, it } from 'vitest';
import { Tv } from '../src/tv.js';

const ON: TvOrder = { wanted: 'on', how: 'cec', hdmi: null, controlled: true, revision: 0 };
const OFF: TvOrder = { ...ON, wanted: 'off' };
const INPUT: TvOrder = { ...ON, wanted: 'input', hdmi: 2 };

/** A television behind the second HDMI cable of the computer. Nothing hangs on the first one. */
function living({ listens = true, answers = true } = {}) {
  const calls: string[] = [];
  const log: string[] = [];
  const set = { time: 0, power: 'standby', address: '2.0.0.0', broken: false, picture: 'yes' };
  const tv = new Tv({
    now: () => set.time,
    log: (text) => log.push(text),
    adapters: () => Promise.resolve(['/dev/cec0', '/dev/cec1']),
    run: (program, args) => {
      if (set.broken) return Promise.reject(new Error('No such device'));
      const line = args.join(' ').replace('-d /dev/', '');
      if (program === 'wlr-randr') {
        if (args.length > 0) {
          calls.push(`picture ${args[1]} ${args[2]}`);
          set.picture = args[2] === '--on' ? 'yes' : 'no';
        }
        return Promise.resolve(
          `HDMI-A-2 "TV"\n  Enabled: ${set.picture}\n  Modes:\n    1920x1080 px\n`,
        );
      }
      if (line.startsWith('cec0')) {
        return Promise.resolve('\tPhysical Address           : f.f.f.f\n');
      }
      const what = line.replace(/^cec1 ?/, '').replace('--to 0 ', '');
      if (what === '') return Promise.resolve(`\tPhysical Address           : ${set.address}\n`);
      if (what === '--give-device-power-status') {
        return Promise.resolve(answers ? `\tpwr-state: ${set.power} (0x01)\n` : 'Timed out\n');
      }
      calls.push(what);
      if (listens && what === '--image-view-on') set.power = 'on';
      if (listens && what === '--standby') set.power = 'standby';
      return Promise.resolve('');
    },
  });
  const wait = async (order: TvOrder, seconds: number) => {
    for (let second = 0; second < seconds; second += 2) {
      set.time += 2_000;
      await tv.follow(order);
    }
  };
  /** What was sent since the last question. */
  const sent = () => calls.splice(0).filter((call) => !call.startsWith('--playback'));
  return { tv, set, log, wait, sent, calls };
}

describe('a television over HDMI', () => {
  it('goes on and off, and says so', async () => {
    const { tv, wait, sent } = living();
    await tv.follow(ON);
    expect(sent()).toEqual(['--image-view-on', '--active-source phys-addr=2.0.0.0']);
    await wait(ON, 20);
    expect([tv.answer, sent()]).toEqual(['on', []]);
    await tv.follow(OFF);
    expect(sent()).toEqual(['--standby']);
    await wait(OFF, 20);
    expect([tv.answer, sent()]).toEqual(['off', []]);
  });

  it('shows the decoder, and comes back', async () => {
    const { tv, sent } = living();
    await tv.follow(INPUT);
    expect(sent()).toEqual(['--image-view-on', '--active-source phys-addr=2.0.0.0']);
    await tv.follow({ ...INPUT, hdmi: 3 });
    expect(sent()).toEqual(['--image-view-on', '--active-source phys-addr=3.0.0.0']);
    await tv.follow(ON);
    expect(sent()).toEqual(['--image-view-on', '--active-source phys-addr=2.0.0.0']);
  });

  it('introduces itself once, and is asked three times at most', async () => {
    const { tv, wait, calls, log } = living({ listens: false });
    await tv.follow(ON);
    await wait(ON, 300);
    expect(calls.filter((call) => call === '--image-view-on')).toHaveLength(3);
    expect(calls.filter((call) => call.startsWith('--playback'))).toHaveLength(1);
    expect(tv.answer).toBe('off');
    expect(log).toContain('The television is still off, asking again');
  });

  it('leaves the last word to somebody with the remote control, until the next command', async () => {
    const { tv, set, wait, sent } = living();
    await tv.follow(ON);
    await wait(ON, 20);
    sent();
    set.power = 'standby';
    await wait(ON, 120);
    expect([tv.answer, sent()]).toEqual(['off', []]);
    await tv.follow({ ...ON, revision: 1 });
    expect(sent()).toHaveLength(2);
  });

  it('is asked once when it never answers', async () => {
    const { tv, wait, sent } = living({ answers: false });
    await tv.follow(OFF);
    await wait(OFF, 120);
    expect([tv.answer, sent()]).toEqual([null, ['--standby']]);
  });

  it('is left alone when nobody chose anything', async () => {
    const { tv, set, wait, calls } = living();
    await tv.follow({ ...ON, controlled: false });
    await wait({ ...ON, controlled: false }, 120);
    expect([calls, set.power]).toEqual([[], 'standby']);
    // Hours that are taken away while it is off must not leave it off.
    await tv.follow(OFF);
    await tv.follow({ ...ON, controlled: false });
    expect(set.power).toBe('on');
  });

  it('survives a cable that comes loose', async () => {
    const { tv, set, log, sent, wait } = living();
    set.broken = true;
    await tv.follow(ON);
    expect(log.at(-1)).toContain('No such device');
    set.broken = false;
    await wait({ ...ON, revision: 1 }, 2);
    expect(sent()).toHaveLength(2);
  });
});

describe('a monitor without control over HDMI', () => {
  const signal = (order: TvOrder): TvOrder => ({ ...order, how: 'signal' });

  it('gets no picture, and gets it back', async () => {
    const { tv, sent } = living();
    // Turning on what is on already would end the browser.
    await tv.follow(signal(ON));
    expect(sent()).toEqual([]);
    await tv.follow(signal(OFF));
    expect(sent()).toEqual(['picture HDMI-A-2 --off']);
    await tv.follow(signal(ON));
    expect(sent()).toEqual(['picture HDMI-A-2 --on']);
  });

  it('gets its picture back after another choice of how to go off', async () => {
    const { tv, sent } = living();
    await tv.follow(signal(OFF));
    sent();
    await tv.follow({ ...ON, how: 'black' });
    expect(sent()).toEqual(['picture HDMI-A-2 --on']);
  });

  it('does not stay on the decoder', async () => {
    const { tv, sent } = living();
    await tv.follow({ ...INPUT, how: 'black' });
    sent();
    await tv.follow({ ...OFF, how: 'black' });
    expect(sent()).toEqual(['--image-view-on', '--active-source phys-addr=2.0.0.0']);
  });
});
