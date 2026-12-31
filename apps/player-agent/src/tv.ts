import type { TvState } from '@dsignos/contracts';
import type { TvOrder } from '@dsignos/player-protocol';

/** Runs a program and answers what it prints. Rejects when it fails or takes too long. */
export type Run = (program: string, args: string[]) => Promise<string>;

export interface Hands {
  run: Run;
  /** The devices in /dev that speak over an HDMI cable. A Raspberry Pi 5 has two. */
  adapters: () => Promise<string[]>;
  now: () => number;
  log: (text: string) => void;
}

const CHECK_AFTER = 10_000;
const CHECK_EVERY = 60_000;
/** After this, somebody with the remote control has the last word. */
const TRIES = 3;

/**
 * Brings the television in the state that the agent asks for. It asks again when the television says
 * that it did not listen, but not forever.
 */
export class Tv {
  /** What the television says about itself. */
  answer: TvState['answer'] = null;
  private last: TvOrder | null = null;
  private tries = 0;
  private lookedAt = -Infinity;
  /** Which adapters have told the television who they are. Once is enough. */
  private readonly introduced = new Set<string>();
  /** The computer sends no picture. */
  private isDark = false;

  constructor(private readonly hands: Hands) {}

  /** Called every few seconds. */
  async follow(order: TvOrder): Promise<void> {
    const { last } = this;
    const now = this.hands.now();
    if (!last || JSON.stringify(last) !== JSON.stringify(order)) {
      this.last = order;
      this.tries = 1;
      this.lookedAt = now;
      // A screen without opening hours stays as it is, until there is something to undo.
      if (order.controlled || last?.controlled) await this.apply(order, last);
      return;
    }
    if (!order.controlled) return;
    const isSettled = this.tries >= TRIES;
    if (now - this.lookedAt < (isSettled ? CHECK_EVERY : CHECK_AFTER)) return;
    this.lookedAt = now;
    this.answer = await this.ask();
    if (isSettled) return;
    const isWrong = this.answer !== null && this.answer !== (order.wanted === 'off' ? 'off' : 'on');
    if (!isWrong || !usesCec(order)) {
      this.tries = TRIES;
      return;
    }
    this.tries++;
    this.hands.log(`The television is still ${this.answer}, asking again`);
    await this.apply(order, last);
  }

  private async apply(order: TvOrder, before: TvOrder | null): Promise<void> {
    const { wanted, how, hdmi } = order;
    this.hands.log(`Television: ${wanted}${hdmi === null ? '' : ` ${hdmi}`}`);
    if (wanted === 'off') {
      if (how === 'cec') return this.onCec((cec) => cec('--to', '0', '--standby'));
      // It must not stay on the other device.
      if (before?.wanted === 'input') await this.show(null);
      if (how === 'signal') await this.setPicture(false);
      return;
    }
    // After a restart it is not known whether there is a picture.
    if (this.isDark || how === 'signal') await this.setPicture(true);
    const wasCec = before !== null && (before.wanted === 'input' || before.how === 'cec');
    if (usesCec(order) || wasCec) await this.show(hdmi);
  }

  /** Turns it on and shows this device, or the one on another input. */
  private async show(hdmi: number | null): Promise<void> {
    await this.onCec(async (cec, own) => {
      await cec('--to', '0', '--image-view-on');
      await cec('--active-source', `phys-addr=${hdmi === null ? own : `${hdmi}.0.0.0`}`);
    });
  }

  private async ask(): Promise<TvState['answer']> {
    let answer: TvState['answer'] = null;
    await this.onCec(async (cec) => {
      const text = await cec('--to', '0', '--give-device-power-status');
      const state = /pwr-state:\s*([\w-]+)/.exec(text)?.[1];
      if (state === 'on' || state === 'to-on') answer = 'on';
      if (state === 'standby' || state === 'to-standby') answer = 'off';
    });
    return answer;
  }

  /** On every cable with something at the other end. One that fails must not stop the other. */
  private async onCec(
    work: (cec: (...args: string[]) => Promise<string>, own: string) => Promise<unknown>,
  ): Promise<void> {
    for (const adapter of await this.hands.adapters()) {
      const cec = (...args: string[]) => this.hands.run('cec-ctl', ['-d', adapter, ...args]);
      try {
        if (!this.introduced.has(adapter)) await cec('--playback', '--osd-name', 'DSignOS');
        this.introduced.add(adapter);
        const about = await cec();
        const own = /Physical Address\s*:\s*([0-9a-f](?:\.[0-9a-f]){3})/i.exec(about)?.[1];
        if (own && own !== 'f.f.f.f') await work(cec, own);
      } catch (error) {
        this.introduced.delete(adapter);
        this.hands.log(`${adapter}: ${reasonOf(error)}`);
      }
    }
  }

  /** Without a signal, most monitors go to sleep. */
  private async setPicture(isOn: boolean): Promise<void> {
    try {
      for (const output of outputsOf(await this.hands.run('wlr-randr', []))) {
        // Turning on what is on already makes cage 0.1.5 crash.
        if (output.isOn === isOn) continue;
        await this.hands.run('wlr-randr', ['--output', output.name, isOn ? '--on' : '--off']);
      }
      this.isDark = !isOn;
    } catch (error) {
      this.hands.log(`The picture could not be turned ${isOn ? 'on' : 'off'}: ${reasonOf(error)}`);
    }
  }
}

/** Each output begins at the start of a line, and what is known about it is indented. */
function outputsOf(text: string): { name: string; isOn: boolean }[] {
  return text.split(/\n(?=\S)/).flatMap((about) => {
    const name = /^(\S+)/.exec(about)?.[1];
    const enabled = /^\s+Enabled:\s*(yes|no)/m.exec(about)?.[1];
    return name && enabled ? [{ name, isOn: enabled === 'yes' }] : [];
  });
}

const usesCec = ({ wanted, how }: TvOrder) => how === 'cec' || wanted === 'input';

const reasonOf = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split('\n')[0];
