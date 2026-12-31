import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Telemetry } from '@dsignos/contracts';
import { Api } from '../src/api.js';
import { Cache } from '../src/cache.js';
import { Clock } from '../src/clock.js';
import { Cloud } from '../src/cloud.js';
import { Commands } from '../src/commands.js';
import { Feeds } from '../src/feeds.js';
import { Rules } from '../src/rules.js';
import { Store } from '../src/store.js';
import { Sync } from '../src/sync.js';
import { FakeCloud } from './fake-cloud.js';

const TELEMETRY: Telemetry = {
  ...{ state: 'idle', softwareVersion: 'test', uptimeSeconds: 1, temperatureC: null },
  ...{ diskFreeBytes: 1, diskTotalBytes: 1, network: { type: 'other' } },
};

/** The agent without its web server and timers: a test decides when a round happens. */
export class Device {
  readonly fake = new FakeCloud();
  readonly clock = new Clock();
  /** What the clock on the wall says. Null for the real time. */
  time: number | null = null;
  freeBytes = 10 ** 12;
  reboots = 0;
  refreshes = 0;
  /** What the page answers. Null when it does not respond. */
  picture: Buffer | null = Buffer.from('a picture');
  store!: Store;
  cache!: Cache;
  rules!: Rules;
  sync!: Sync;
  feeds!: Feeds;
  cloud!: Cloud;

  private constructor(readonly directory: string) {}

  static async create(): Promise<Device> {
    const device = new Device(await mkdtemp(path.join(os.tmpdir(), 'dsignos-')));
    await device.fake.start();
    await device.boot();
    return device;
  }

  static async paired(): Promise<Device> {
    const device = await Device.create();
    await device.round();
    device.fake.enterCode();
    await device.round();
    return device;
  }

  async boot(): Promise<void> {
    this.store = new Store(this.directory);
    this.cache = new Cache(this.directory, () => Promise.resolve(this.freeBytes));
    const api = new Api(this.fake.address, this.clock);
    this.rules = new Rules(this.store);
    const now = () => this.time ?? this.clock.now();
    this.sync = new Sync(this.store, this.cache, api, this.rules, now);
    this.feeds = new Feeds(this.store, api);
    const commands = new Commands(this.store, api, {
      refresh: () => this.refreshes++,
      reboot: () => Promise.resolve(void this.reboots++),
      setVolume: (volume) => this.rules.setVolume(volume, now()),
      switchTv: (power) => this.rules.switchTv(power, now()),
      screenshot: () =>
        this.picture
          ? Promise.resolve(this.picture)
          : Promise.reject(new Error('The screen does not respond.')),
    });
    const measure = () => {
      const manifestVersion = this.version ?? null;
      return Promise.resolve({ ...TELEMETRY, manifestVersion });
    };
    this.cloud = new Cloud(this.store, api, this.clock, this.sync, this.feeds, commands, measure);
    await this.sync.start();
  }

  /** As when the power fails: whatever is not on disk is gone. */
  async restart(): Promise<void> {
    this.sync.stop();
    await this.sync.settled();
    this.store.close();
    await this.boot();
  }

  /** A round with the server, and the downloads that it starts. */
  async round({ hurry = true } = {}): Promise<void> {
    if (hurry) this.sync.hurry();
    await this.cloud.round();
    await this.sync.settled();
  }

  get version(): number | undefined {
    return this.sync.program?.manifest.version;
  }

  async remove(): Promise<void> {
    this.sync.stop();
    await this.sync.settled();
    await this.fake.stop();
    this.store.close();
    await rm(this.directory, { recursive: true });
  }
}
