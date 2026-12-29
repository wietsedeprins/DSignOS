import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readdir, rename, rm, stat, statfs } from 'node:fs/promises';
import path from 'node:path';
import { isSafeAddress } from './config.js';

/** Space that stays free for the system and the playback log. */
const RESERVE_BYTES = 200 * 1024 * 1024;
const STALLED_AFTER = 30_000;

export interface Asset {
  sha256: string;
  sizeBytes: number;
}

/**
 * Files by the SHA-256 of their contents. A file gets that name only after it was checked, so
 * whatever has the name and the right size is complete.
 */
export class Cache {
  readonly directory: string;

  constructor(
    stateDir: string,
    private readonly freeBytes = availableBytes,
  ) {
    this.directory = path.join(stateDir, 'cache', 'sha256');
  }

  async prepare(): Promise<void> {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
  }

  fileOf(sha256: string): string {
    return path.join(this.directory, sha256);
  }

  async has({ sha256, sizeBytes }: Asset): Promise<boolean> {
    return (await sizeOf(this.fileOf(sha256))) === sizeBytes;
  }

  async missing<T extends Asset>(assets: T[]): Promise<T[]> {
    const present = await Promise.all(assets.map((asset) => this.has(asset)));
    return assets.filter((_, index) => !present[index]);
  }

  /** Reads a whole file again, for when the screen could not show it. Removes a damaged one. */
  async recheck({ sha256 }: Asset): Promise<boolean> {
    const file = this.fileOf(sha256);
    const intact = (await hashOf(file).catch(() => null)) === sha256;
    if (!intact) await rm(file, { force: true });
    return intact;
  }

  async list(): Promise<{ sha256: string; partial: boolean }[]> {
    return (await readdir(this.directory)).map((name) => ({
      sha256: name.replace(/\.part$/, ''),
      partial: name.endsWith('.part'),
    }));
  }

  async remove({ sha256, partial }: { sha256: string; partial: boolean }): Promise<void> {
    await rm(this.fileOf(sha256) + (partial ? '.part' : ''), { force: true });
  }

  async hasRoomFor(assets: Asset[]): Promise<boolean> {
    let needed = RESERVE_BYTES;
    for (const { sha256, sizeBytes } of assets) {
      needed += sizeBytes - ((await sizeOf(`${this.fileOf(sha256)}.part`)) ?? 0);
    }
    return (await this.freeBytes(this.directory)) >= needed;
  }

  /** Continues where an earlier attempt stopped, also after a restart. */
  async download({ sha256, sizeBytes }: Asset, url: string, stop: AbortSignal): Promise<void> {
    if (!isSafeAddress(url)) throw new Error('Refused a download address without https');
    const part = `${this.fileOf(sha256)}.part`;
    let received = (await sizeOf(part)) ?? 0;
    if (received > sizeBytes) received = 0;

    if (received < sizeBytes) {
      const stalled = new AbortController();
      const timer = setTimeout(() => stalled.abort(new Error('Download stalled')), STALLED_AFTER);
      try {
        const response = await fetch(url, {
          headers: received > 0 ? { Range: `bytes=${received}-` } : {},
          signal: AbortSignal.any([stop, stalled.signal]),
        });
        if (!response.ok || !response.body) {
          await response.body?.cancel();
          throw new Error(`HTTP ${response.status} for a file`);
        }
        // Without 206 the whole file comes again.
        const resumed = received > 0 && response.status === 206;
        if (!resumed) received = 0;
        const file = await open(part, resumed ? 'a' : 'w', 0o600);
        try {
          for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
            timer.refresh();
            received += chunk.length;
            if (received > sizeBytes) break;
            await file.writeFile(chunk);
          }
          await file.sync();
        } finally {
          await file.close();
        }
      } finally {
        clearTimeout(timer);
      }
    }

    if (received < sizeBytes) throw new Error('Download ended too early');
    if (received > sizeBytes || (await hashOf(part, stop)) !== sha256) {
      await rm(part, { force: true });
      throw new Error('A downloaded file has the wrong contents');
    }
    stop.throwIfAborted();
    await rename(part, this.fileOf(sha256));
    await syncDirectory(this.directory);
  }
}

async function sizeOf(file: string): Promise<number | null> {
  try {
    return (await stat(file)).size;
  } catch {
    return null;
  }
}

async function hashOf(file: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file, { signal })) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** Makes sure that the new name itself survives a power cut. */
async function syncDirectory(directory: string): Promise<void> {
  const handle = await open(directory, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function availableBytes(directory: string): Promise<number> {
  const { bavail, bsize } = await statfs(directory);
  return bavail * bsize;
}
