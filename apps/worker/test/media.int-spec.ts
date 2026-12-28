import { createHash, randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import type { MediaMimeType } from '@dsignos/contracts';
import type { PrismaClient } from '@dsignos/database';
import {
  mediaKey,
  MediaQueue,
  type MediaRef,
  MediaStorage,
  parseEnv,
  uploadKey,
} from '@dsignos/server-kit';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DATABASE } from '../src/database.js';
import { workerEnvSchema } from '../src/env.js';
import { MALWARE_SCANNER, type MalwareScanner } from '../src/media/malware-scanner.js';
import { MediaMaintenance } from '../src/media/media-maintenance.js';
import { MediaProcessor } from '../src/media/media-processor.js';
import { WorkerModule } from '../src/worker.module.js';
import { padded, picture, rotatedVideo, video } from './support/fixtures.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

let app: INestApplication;
let db: PrismaClient;
let storage: MediaStorage;
let queue: MediaQueue;
let processor: MediaProcessor;
let maintenance: MediaMaintenance;
let scanner: MalwareScanner;
let tenantId: string;

beforeAll(async () => {
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  }
  const env = parseEnv(workerEnvSchema, { ...process.env, CLAMD_URL: '' });
  const module = await Test.createTestingModule({ imports: [WorkerModule.forRoot(env)] }).compile();
  app = module.createNestApplication();
  await app.init();
  db = app.get<PrismaClient>(DATABASE);
  storage = app.get(MediaStorage);
  queue = app.get(MediaQueue);
  processor = app.get(MediaProcessor);
  maintenance = app.get(MediaMaintenance);
  scanner = app.get<MalwareScanner>(MALWARE_SCANNER);
  tenantId = await newTenant();
});
afterAll(async () => {
  await queue.queue.obliterate({ force: true });
  await app.close();
});

const newTenant = async () =>
  (await db.tenant.create({ data: { name: 'Test', slug: randomUUID() } })).id;

const find = ({ assetId }: MediaRef) =>
  db.mediaAsset.findUnique({ where: { id: assetId }, include: { files: true } });

/** What the API leaves behind after an upload, with the job still to be queued. */
async function uploaded(
  bytes: Buffer,
  claimed: MediaMimeType = 'image/png',
  owner = tenantId,
): Promise<MediaRef> {
  const { id } = await db.mediaAsset.create({
    data: {
      tenantId: owner,
      name: 'Test',
      mimeType: claimed,
      sizeBytes: bytes.length,
      status: 'processing',
    },
  });
  const ref = { tenantId: owner, assetId: id };
  await storage.uploadBytes(uploadKey(ref), bytes, claimed);
  return ref;
}

async function processed(bytes: Buffer, claimed?: MediaMimeType, owner?: string) {
  const ref = await uploaded(bytes, claimed, owner);
  await processor.process(ref);
  return { ref, asset: await find(ref) };
}

const stored = (ref: MediaRef) =>
  Promise.all(
    [uploadKey(ref), mediaKey(ref, 'original'), mediaKey(ref, 'thumbnail')].map(
      async (key) => (await storage.sizeOf(key)) !== null,
    ),
  );

const age = (ref: MediaRef, ms: number) =>
  db.$executeRaw`UPDATE media_assets SET updated_at = ${new Date(Date.now() - ms)} WHERE id = ${ref.assetId}::uuid`;

describe('good files', () => {
  it('go through the queue and become ready, with every file on record', async () => {
    const bytes = await picture(1920, 1080).png().toBuffer();
    const ref = await uploaded(bytes);
    await queue.process(ref);
    await vi.waitFor(async () => expect((await find(ref))?.status).toBe('ready'), {
      timeout: 20_000,
    });
    const asset = await find(ref);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    expect(asset).toMatchObject({
      mimeType: 'image/png',
      sizeBytes: BigInt(bytes.length),
      width: 1920,
      height: 1080,
      durationMs: null,
      sha256,
      scanResult: 'not_scanned',
      rejectionReason: null,
    });
    const files = Object.fromEntries(asset?.files.map((file) => [file.kind, file]) ?? []);
    expect(files.original).toMatchObject({ sha256, sizeBytes: BigInt(bytes.length) });
    expect(files.thumbnail).toMatchObject({ mimeType: 'image/webp', width: 480, height: 270 });
    await vi.waitFor(async () => expect(await stored(ref)).toEqual([false, true, true]));

    const original = await fetch(await storage.signDownload(files.original?.objectKey ?? ''));
    expect(original.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await original.arrayBuffer()).equals(bytes)).toBe(true);
    const thumbnail = await fetch(await storage.signDownload(files.thumbnail?.objectKey ?? ''));
    const content = Buffer.from(await thumbnail.arrayBuffer());
    expect(createHash('sha256').update(content).digest('hex')).toBe(files.thumbnail?.sha256);
    expect((await sharp(content).metadata()).format).toBe('webp');
  });

  it('keep their real type when the browser named another allowed one', async () => {
    const { asset } = await processed(await picture().webp().toBuffer(), 'image/jpeg');
    expect(asset).toMatchObject({ status: 'ready', mimeType: 'image/webp' });
  });

  it('are measured upright, and lose the metadata of a photo in the thumbnail', async () => {
    const photo = await picture(640, 360)
      .jpeg()
      .withMetadata({ orientation: 6 })
      .withExifMerge({ IFD3: { GPSLatitudeRef: 'N' } })
      .toBuffer();
    const { ref, asset } = await processed(photo, 'image/jpeg');
    expect(asset).toMatchObject({ status: 'ready', width: 360, height: 640 });
    const response = await fetch(await storage.signDownload(mediaKey(ref, 'thumbnail')));
    const thumbnail = await sharp(Buffer.from(await response.arrayBuffer())).metadata();
    expect(thumbnail).toMatchObject({ width: 270, height: 480 });
    expect(thumbnail.exif).toBeUndefined();
  });

  it('can be a video', async () => {
    const { asset } = await processed(await video(), 'video/mp4');
    expect(asset).toMatchObject({ status: 'ready', width: 640, height: 360 });
    expect(asset?.durationMs).toBeGreaterThan(1_900);
    expect(asset?.durationMs).toBeLessThan(2_200);
    expect(asset?.files).toHaveLength(2);
  });

  it('can be a video that a phone recorded upright', async () => {
    const { asset } = await processed(await rotatedVideo(), 'video/mp4');
    expect(asset).toMatchObject({ status: 'ready', width: 360, height: 640 });
    const thumbnail = asset?.files.find(({ kind }) => kind === 'thumbnail');
    expect(thumbnail).toMatchObject({ width: 270, height: 480 });
  });

  it('can be large', async () => {
    const large = padded(await video(), 150 * 1024 * 1024);
    const { ref, asset } = await processed(large, 'video/mp4');
    expect(asset).toMatchObject({ status: 'ready', sizeBytes: BigInt(large.length) });
    expect(await storage.sizeOf(mediaKey(ref, 'original'))).toBe(large.length);
  });
});

describe('bad files', () => {
  it.each<[string, string, () => Promise<Buffer> | Buffer, MediaMimeType]>([
    ['a web page', 'unsupported_type', () => Buffer.from('<script>alert(1)</script>'), 'image/png'],
    ['an SVG image', 'unsupported_type', () => Buffer.from('<svg xmlns="x"/>'), 'image/png'],
    ['a GIF', 'unsupported_type', () => picture(9, 9).gif().toBuffer(), 'image/png'],
    ['QuickTime', 'unsupported_type', () => video({ extension: 'mov' }), 'video/mp4'],
    [
      'a web page behind the signature of a PNG',
      'damaged',
      () => Buffer.from('\x89PNG\r\n\x1a\n<script>alert(1)</script>', 'latin1'),
      'image/png',
    ],
    [
      'an image that is cut off',
      'damaged',
      async () => (await picture().jpeg().toBuffer()).subarray(0, 9_000),
      'image/jpeg',
    ],
    [
      'a video that is cut off',
      'damaged',
      async () => (await video()).subarray(0, 20_000),
      'video/mp4',
    ],
    [
      'an image that is too wide',
      'image_dimensions',
      () => picture(8_200, 10).png().toBuffer(),
      'image/png',
    ],
    ['a 4K video', 'video_dimensions', () => video({ size: '3840x2160', seconds: 1 }), 'video/mp4'],
    ['100 frames per second', 'video_frame_rate', () => video({ rate: 100 }), 'video/mp4'],
    ['another codec', 'video_codec', () => video({ codec: ['-c:v', 'mpeg4'] }), 'video/mp4'],
    [
      'colours that a player cannot decode',
      'video_codec',
      () => video({ codec: ['-c:v', 'libx264', '-pix_fmt', 'yuv444p'] }),
      'video/mp4',
    ],
    ['another audio codec', 'video_codec', () => video({ audio: ['-c:a', 'ac3'] }), 'video/mp4'],
    [
      'an image that is too large and poses as a video',
      'too_large',
      async () => Buffer.concat([await picture().png().toBuffer(), Buffer.alloc(26 * 1024 * 1024)]),
      'video/mp4',
    ],
  ])('%s is rejected as %s', async (_name, reason, make, claimed) => {
    const { ref, asset } = await processed(await make(), claimed);
    expect(asset).toMatchObject({ status: 'rejected', rejectionReason: reason, sha256: null });
    expect(asset?.files).toEqual([]);
    expect(await stored(ref)).toEqual([false, false, false]);
  });

  it('are rejected when the virus scanner finds something', async () => {
    vi.spyOn(scanner, 'scan').mockResolvedValueOnce('infected');
    const { asset } = await processed(await picture().png().toBuffer());
    expect(asset).toMatchObject({ status: 'rejected', rejectionReason: 'malware' });
  });
});

describe('duplicates', () => {
  it('are refused within a tenant, and allowed between tenants', async () => {
    const bytes = await picture().png().toBuffer();
    const first = await processed(bytes);
    const second = await processed(bytes);
    expect(second.asset).toMatchObject({
      status: 'rejected',
      rejectionReason: 'duplicate',
      duplicateOfId: first.ref.assetId,
    });
    const elsewhere = await processed(bytes, 'image/png', await newTenant());
    expect(elsewhere.asset).toMatchObject({ status: 'ready', duplicateOfId: null });
  });

  it('are refused when both are checked at once', async () => {
    const bytes = await picture().png().toBuffer();
    const refs = [await uploaded(bytes), await uploaded(bytes), await uploaded(bytes)];
    await Promise.all(refs.map((ref) => processor.process(ref)));
    const assets = await Promise.all(refs.map(find));
    expect(assets.map((asset) => asset?.status).sort()).toEqual(['ready', 'rejected', 'rejected']);
    const ready = assets.find((asset) => asset?.status === 'ready');
    for (const asset of assets.filter((other) => other !== ready)) {
      expect(asset?.duplicateOfId).toBe(ready?.id);
    }
  });
});

describe('jobs', () => {
  it('do nothing for media of another tenant', async () => {
    const ref = await uploaded(await picture().png().toBuffer());
    const forged = { ...ref, tenantId: await newTenant() };
    await processor.process(forged);
    await processor.markFailed(forged);
    expect((await find(ref))?.status).toBe('processing');
    await db.mediaAsset.update({ where: { id: ref.assetId }, data: { status: 'deleted' } });
    await processor.purge(forged);
    expect((await find(ref))?.status).toBe('deleted');
    expect(await stored(ref)).toEqual([true, false, false]);
  });

  it('can run twice', async () => {
    const ref = await uploaded(await picture().png().toBuffer());
    // The loser can find the upload gone; its next attempt then sees that the work is done.
    await Promise.allSettled([processor.process(ref), processor.process(ref)]);
    await processor.process(ref);
    const asset = await find(ref);
    expect(asset?.status).toBe('ready');
    expect(asset?.files).toHaveLength(2);
    expect(await stored(ref)).toEqual([false, true, true]);
  });

  it('that keep failing leave the media failed, and a new attempt can still succeed', async () => {
    const ref = await uploaded(await picture().png().toBuffer());
    const scan = vi.spyOn(scanner, 'scan');
    for (let i = 0; i < 3; i++) scan.mockRejectedValueOnce(new Error('scanner down'));
    scan.mockClear();
    await queue.queue.add('process', ref, { jobId: ref.assetId, attempts: 3, backoff: 10 });
    await vi.waitFor(async () => expect((await find(ref))?.status).toBe('failed'), {
      timeout: 20_000,
    });
    expect(scan).toHaveBeenCalledTimes(3);
    expect(await queue.stateOf(ref.assetId)).toBe('failed');
    expect(await stored(ref)).toEqual([true, false, false]);

    await db.mediaAsset.update({ where: { id: ref.assetId }, data: { status: 'processing' } });
    await queue.process(ref);
    await vi.waitFor(async () => expect((await find(ref))?.status).toBe('ready'), {
      timeout: 20_000,
    });
  });

  it('leave nothing behind when the media is deleted halfway', async () => {
    const ref = await uploaded(await picture().png().toBuffer());
    vi.spyOn(scanner, 'scan').mockImplementationOnce(async () => {
      await db.mediaAsset.update({ where: { id: ref.assetId }, data: { status: 'deleted' } });
      await processor.purge(ref);
      return 'not_scanned';
    });
    await processor.process(ref);
    expect(await find(ref)).toBeNull();
    expect(await stored(ref)).toEqual([false, false, false]);
  });

  it('leave no temporary files', async () => {
    await processed(Buffer.from('nonsense'));
    const leftovers = (await readdir(tmpdir())).filter((name) => name.startsWith('dsignos-media-'));
    expect(leftovers).toEqual([]);
  });
});

describe('maintenance', () => {
  it('removes deleted media with all its files', async () => {
    const { ref } = await processed(await picture().png().toBuffer());
    await db.mediaAsset.update({
      where: { id: ref.assetId },
      data: { status: 'deleted', sha256: null },
    });
    await maintenance.run();
    await vi.waitFor(async () => expect(await find(ref)).toBeNull(), { timeout: 10_000 });
    expect(await stored(ref)).toEqual([false, false, false]);
  });

  it('cleans up uploads that were broken off, but not recent ones', async () => {
    const [old, recent] = [await uploaded(Buffer.from('x')), await uploaded(Buffer.from('x'))];
    await db.mediaAsset.updateMany({
      where: { id: { in: [old.assetId, recent.assetId] } },
      data: { status: 'uploading' },
    });
    await age(old, DAY + MINUTE);
    await age(recent, DAY - MINUTE);
    await maintenance.run();
    await vi.waitFor(async () => expect(await find(old)).toBeNull(), { timeout: 10_000 });
    expect((await find(recent))?.status).toBe('uploading');
    expect(await stored(old)).toEqual([false, false, false]);
  });

  it('queues work again after Redis lost it', async () => {
    const ref = await uploaded(await picture().png().toBuffer());
    await age(ref, 2 * MINUTE);
    await maintenance.run();
    await vi.waitFor(async () => expect((await find(ref))?.status).toBe('ready'), {
      timeout: 20_000,
    });
  });
});
