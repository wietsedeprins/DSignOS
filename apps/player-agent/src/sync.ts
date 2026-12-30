import { EventEmitter } from 'node:events';
import type { PlayerProblem } from '@dsignos/contracts';
import {
  type Asset,
  assetsOf,
  type Manifest,
  type ManifestReply,
  openManifest,
} from '@dsignos/player-protocol';
import type { Api } from './api.js';
import type { Cache } from './cache.js';
import { log, reasonOf } from './log.js';
import { Program } from './program.js';
import type { Identity, Store, StoredManifest } from './store.js';

class DiskFull extends Error {
  constructor() {
    super('The disk is too full');
  }
}

const PARALLEL_DOWNLOADS = 2;
const FIRST_RETRY = 5_000;
/** A file that keeps failing must not use up the internet connection of a venue. */
const LAST_RETRY = 30 * 60_000;
const DAY = 24 * 60 * 60_000;
/** Something that comes back every week does not have to be downloaded every week. */
const KEEP_UNUSED = 8 * DAY;

interface Target {
  stored: StoredManifest;
  program: Program;
  assets: Asset[];
  downloads: Record<string, string>;
  stop: AbortController;
  running: Promise<void> | null;
  failures: number;
  diskFull: boolean;
  retryAt: number;
  /** Its files are large enough to disturb the place, so they come at night. */
  waits: boolean;
}

export interface Night {
  /** Hears about every new manifest, before its files are here. */
  follow: (manifest: Manifest) => void;
  mayDownload: (time: number) => boolean;
}

/** Brings what the API has planned to this device, and switches over only when all of it is here. */
export class Sync extends EventEmitter<{ change: [] }> {
  program: Program | null = null;
  private target: Target | null = null;
  /** A file of the current manifest is gone, so its download address is needed again. */
  private incomplete = false;
  /** Only one attempt at a time may write to the cache. */
  private lastRun = Promise.resolve();
  /** Somebody asked for the newest content, so it does not wait for the night. */
  private isHurried = false;

  constructor(
    private readonly store: Store,
    private readonly cache: Cache,
    private readonly api: Pick<Api, 'manifest'>,
    private readonly night: Night,
    private readonly now: () => number,
  ) {
    super();
  }

  /** Continues with what was playing before the restart. Needs no connection. */
  async start(): Promise<void> {
    await this.cache.prepare();
    for (const stored of this.store.manifests()) {
      try {
        const program = new Program(openManifest(stored, stored.manifestKey));
        this.program = program;
        // After an update from a version that did not know about them.
        if (this.store.device === null) this.night.follow(program.manifest);
        this.incomplete = (await this.cache.missing(assetsOf(program.manifest))).length > 0;
        if (this.incomplete) log('Some files are gone from the cache and will be downloaded again');
        return;
      } catch (error) {
        log(`Stored manifest ${stored.version} cannot be used: ${reasonOf(error)}`);
        this.store.removeManifest(stored.version);
      }
    }
  }

  get isDownloading(): boolean {
    return this.target !== null && !this.target.waits;
  }

  get waitsForNight(): boolean {
    return this.target?.waits ?? false;
  }

  /** Why the newest content is not here yet. Null while it still goes well. */
  get problem(): Extract<PlayerProblem, 'disk_full' | 'download_failed'> | null {
    if (!this.target) return null;
    if (this.target.diskFull) return 'disk_full';
    return this.target.failures >= 3 ? 'download_failed' : null;
  }

  /** The device now belongs to another player. */
  reset(): void {
    this.abandon();
    this.program = null;
    this.incomplete = false;
    this.emit('change');
  }

  /** Asks what must play. Downloads go on in the background. */
  async poll({ credential, manifestKey }: Identity): Promise<void> {
    const active = this.program?.manifest.version ?? null;
    const { manifest } = await this.api.manifest(credential, this.incomplete ? null : active);
    if (manifest === null) {
      this.isHurried = false;
      return this.abandon();
    }
    this.consider(manifest, manifestKey);
  }

  /** Tries again at once what is waiting after a failure. */
  hurry(): void {
    this.isHurried = true;
    if (this.target) this.target.retryAt = 0;
  }

  /** The screen could not show this file. Finds out whether the copy on this device is damaged. */
  async recheck(asset: Asset): Promise<void> {
    if (await this.cache.recheck(asset)) return;
    log(`Removed a damaged file: ${asset.sha256.slice(0, 12)}`);
    this.incomplete = true;
  }

  /** Resolves when nothing is being downloaded any more. For tests and for shutting down. */
  async settled(): Promise<void> {
    await this.lastRun;
  }

  stop(): void {
    this.abandon();
  }

  private consider(
    { payload, signature, downloads }: NonNullable<ManifestReply['manifest']>,
    manifestKey: string,
  ): void {
    let target = this.target;
    if (target?.stored.payload === payload) {
      // The addresses expire, so every answer replaces them.
      target.downloads = downloads;
      target.stored = { ...target.stored, signature, manifestKey };
    } else {
      const manifest = openManifest({ payload, signature }, manifestKey);
      const { playerId, version } = manifest;
      if (playerId !== this.store.playerId) throw new Error('This manifest is for another player');
      if (version < (this.program?.manifest.version ?? 0)) {
        throw new Error('This manifest is older than the current one');
      }
      const program = new Program(manifest);
      this.abandon();
      target = {
        stored: { version, payload, signature, manifestKey },
        ...{ program, downloads, assets: assetsOf(manifest) },
        ...{ stop: new AbortController(), running: null, failures: 0, diskFull: false, retryAt: 0 },
        waits: false,
      };
      this.night.follow(manifest);
      this.target = target;
      this.emit('change');
    }
    // While it waits, there is no need to look at the disk again.
    if (target.waits && this.mustWait(target)) return;
    if (target.running === null && Date.now() >= target.retryAt) {
      const next = target;
      target.running = this.lastRun.then(() => this.fetchAndActivate(next));
      this.lastRun = target.running;
    }
  }

  /** Not when there is nothing else to show, or when it goes before everything. */
  private mustWait({ program }: Target): boolean {
    const now = this.now();
    if (this.isHurried || this.night.mayDownload(now) || !this.program?.at(now)) return false;
    const isRepair = program.manifest.version === this.program.manifest.version;
    return !isRepair && program.urgencyAt(now) === null;
  }

  private abandon(): void {
    this.target?.stop.abort(new Error('Replaced by something newer'));
    this.target = null;
  }

  private async fetchAndActivate(target: Target): Promise<void> {
    const { version } = target.stored;
    try {
      target.stop.signal.throwIfAborted();
      const missing = await this.cache.missing(target.assets);
      const waits = missing.length > 0 && this.mustWait(target);
      if (waits) {
        target.running = null;
        target.waits = true;
        log(`Manifest ${version}: ${missing.length} file(s) wait for the night`);
        this.emit('change');
        return;
      }
      target.waits = false;
      if (missing.length > 0) {
        log(`Manifest ${version}: downloading ${missing.length} file(s)`);
        await this.makeRoom(target, missing);
        await this.downloadAll(target, missing);
      }
      // Looks at the disk again instead of trusting that everything went well.
      if ((await this.cache.missing(target.assets)).length > 0) throw new Error('Files are gone');
      target.stop.signal.throwIfAborted();
      this.store.activate(target.stored);
    } catch (error) {
      target.running = null;
      if (target !== this.target) return;
      target.failures++;
      target.diskFull = error instanceof DiskFull;
      const wait = Math.min(FIRST_RETRY * 2 ** (target.failures - 1), LAST_RETRY);
      target.retryAt = Date.now() + wait * (0.75 + Math.random() / 2);
      log(`Manifest ${version} is waiting: ${reasonOf(error)}. The current content keeps playing.`);
      this.emit('change');
      return;
    }
    this.program = target.program;
    this.incomplete = false;
    this.isHurried = false;
    this.target = null;
    log(`Manifest ${version} is active`);
    this.emit('change');
    await this.evict().catch((error: unknown) => log(`Cleaning up failed: ${reasonOf(error)}`));
  }

  private async downloadAll({ stop, ...target }: Target, missing: Asset[]): Promise<void> {
    const queue = [...missing];
    const failed: unknown[] = [];
    const work = async () => {
      for (let asset = queue.shift(); asset; asset = queue.shift()) {
        try {
          stop.signal.throwIfAborted();
          const url = this.target?.downloads[asset.sha256] ?? target.downloads[asset.sha256];
          if (url === undefined) throw new Error('A file has no download address');
          await this.cache.download(asset, url, stop.signal);
        } catch (error) {
          if (stop.signal.aborted) throw error;
          // The others can still succeed, and are then ready for the next attempt.
          failed.push(error);
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL_DOWNLOADS }, work));
    if (failed.length > 0) throw failed[0];
  }

  private async makeRoom(target: Target, missing: Asset[]): Promise<void> {
    if (await this.cache.hasRoomFor(missing)) return;
    await this.evict({ target, keepUnusedFor: 0 });
    if (!(await this.cache.hasRoomFor(missing))) throw new DiskFull();
  }

  /** Removes files that no manifest needs, after a while. */
  private async evict(options: { target?: Target; keepUnusedFor?: number } = {}): Promise<void> {
    const { target = this.target, keepUnusedFor = KEEP_UNUSED } = options;
    const needed = new Set(target?.assets.map(({ sha256 }) => sha256));
    for (const { payload, manifestKey, signature, version } of this.store.manifests()) {
      // With too little space, only what plays now is safe.
      if (keepUnusedFor === 0 && version !== this.program?.manifest.version) continue;
      const manifest = openManifest({ payload, signature }, manifestKey);
      for (const { sha256 } of assetsOf(manifest)) needed.add(sha256);
    }
    const now = Date.now();
    for (const file of await this.cache.list()) {
      if (needed.has(file.sha256)) this.store.forgetUnused(file.sha256);
      else if (now - this.store.unusedSince(file.sha256, now) >= keepUnusedFor) {
        await this.cache.remove(file);
        this.store.forgetUnused(file.sha256);
      }
    }
  }
}
