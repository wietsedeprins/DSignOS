import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  DEFAULT_STORAGE_GB,
  GB,
  MAX_DOCUMENT_PAGES,
  type UploadMimeType,
} from '@dsignos/contracts';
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
import { DOCUMENT_CONVERTER, type DocumentConverter } from '../src/media/document.js';
import { MALWARE_SCANNER, type MalwareScanner } from '../src/media/malware-scanner.js';
import { MediaMaintenance } from '../src/media/media-maintenance.js';
import { MediaProcessor } from '../src/media/media-processor.js';
import { WorkerModule } from '../src/worker.module.js';
import { lockedPdf, padded, pdf, picture, rotatedVideo, sound, video } from './support/fixtures.js';

const OFF = { CLAMD_URL: '', DOCUMENT_CONVERTER_URL: '' };
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

let app: INestApplication;
let db: PrismaClient;
let storage: MediaStorage;
let queue: MediaQueue;
let processor: MediaProcessor;
let maintenance: MediaMaintenance;
let scanner: MalwareScanner;
let documents: DocumentConverter;
let tenantId: string;

beforeAll(async () => {
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  }
  const env = parseEnv(workerEnvSchema, { ...process.env, ...OFF });
  const module = await Test.createTestingModule({ imports: [WorkerModule.forRoot(env)] }).compile();
  app = module.createNestApplication();
  await app.init();
  db = app.get<PrismaClient>(DATABASE);
  storage = app.get(MediaStorage);
  queue = app.get(MediaQueue);
  processor = app.get(MediaProcessor);
  maintenance = app.get(MediaMaintenance);
  scanner = app.get<MalwareScanner>(MALWARE_SCANNER);
  documents = app.get<DocumentConverter>(DOCUMENT_CONVERTER);
  tenantId = await newTenant();
});
afterAll(async () => {
  await queue.queue.obliterate({ force: true });
  await queue.conversions.obliterate({ force: true });
  await app.close();
});

const newTenant = async () =>
  (await db.tenant.create({ data: { name: 'Test', slug: randomUUID() } })).id;

const find = ({ assetId }: MediaRef) =>
  db.mediaAsset.findUnique({ where: { id: assetId }, include: { files: true } });

/** What the API leaves behind after an upload, with the job still to be queued. */
async function uploaded(
  bytes: Buffer,
  claimed: UploadMimeType = 'image/png',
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

async function processed(bytes: Buffer, claimed?: UploadMimeType, owner?: string) {
  const ref = await uploaded(bytes, claimed, owner);
  await processor.process(ref);
  return { ref, asset: await find(ref) };
}

/** Waits until the worker has converted it in its own queue. */
async function converted(bytes: Buffer, claimed: UploadMimeType) {
  const { ref } = await processed(bytes, claimed);
  await vi.waitFor(async () => expect((await find(ref))?.status).not.toBe('processing'), {
    timeout: 60_000,
    interval: 200,
  });
  return { ref, asset: await find(ref) };
}

const contents = async (ref: MediaRef) => {
  const response = await fetch(await storage.signDownload(mediaKey(ref, 'original')));
  return Buffer.from(await response.arrayBuffer());
};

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
  it.each<[string, string, () => Promise<Buffer> | Buffer, UploadMimeType]>([
    ['a web page', 'unsupported_type', () => Buffer.from('<script>alert(1)</script>'), 'image/png'],
    ['a drawing without a size', 'damaged', () => Buffer.from('<svg xmlns="x"/>'), 'image/png'],
    ['a font that poses as a picture', 'unsupported_type', () => Buffer.from('wOF2'), 'image/png'],
    ['a font with nothing in it', 'damaged', () => Buffer.from('wOF2'), 'font/woff2'],
    ['a PDF with nothing in it', 'damaged', () => Buffer.from('%PDF-1.4'), 'application/pdf'],
    ['a PDF with a password', 'document_locked', lockedPdf, 'application/pdf'],
    [
      'a PDF with too many pages',
      'too_many_pages',
      () => pdf(Array<string>(MAX_DOCUMENT_PAGES + 1).fill('X')),
      'application/pdf',
    ],
    ['a song that poses as a picture', 'unsupported_type', () => sound('mp3'), 'image/png'],
    [
      'a picture that poses as a song',
      'unsupported_type',
      () => picture().png().toBuffer(),
      'audio/mpeg',
    ],
    ['a song with nothing in it', 'damaged', () => Buffer.from('ID3\x04\0'), 'audio/mpeg'],
    ['Word without a converter', 'documents_off', () => Buffer.from('PK\x03\x04'), DOCX],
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
    [
      'a video with a lie about its codec',
      'damaged',
      () => Buffer.from('\0\0\0\x18ftypisom'),
      'video/mp4',
    ],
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

describe('converting', () => {
  it.each<[string, () => Promise<Buffer>, UploadMimeType, object]>([
    [
      'a 4K video',
      () => video({ size: '3840x2160', seconds: 1 }),
      'video/mp4',
      { width: 1920, height: 1080 },
    ],
    ['100 frames per second', () => video({ rate: 100 }), 'video/mp4', { width: 640 }],
    ['another codec', () => video({ codec: ['-c:v', 'mpeg4'] }), 'video/mp4', { width: 640 }],
    [
      'colours that a player cannot decode',
      () => video({ codec: ['-c:v', 'libx264', '-pix_fmt', 'yuv444p'] }),
      'video/mp4',
      { width: 640 },
    ],
    ['another audio codec', () => video({ audio: ['-c:a', 'ac3'] }), 'video/mp4', { width: 640 }],
    ['QuickTime', () => video({ extension: 'mov' }), 'video/quicktime', { width: 640 }],
    [
      'WebM',
      () => video({ extension: 'webm', codec: ['-c:v', 'libvpx'], audio: ['-c:a', 'libvorbis'] }),
      'video/webm',
      { width: 640 },
    ],
    [
      'an odd size',
      () => video({ size: '641x361', extension: 'mkv', codec: ['-c:v', 'ffv1'] }),
      'video/x-matroska',
      { width: 640, height: 360 },
    ],
    [
      'Windows Media',
      () => video({ extension: 'wmv', codec: ['-c:v', 'wmv2'], audio: ['-c:a', 'wmav2'] }),
      'video/x-ms-wmv',
      { width: 640 },
    ],
  ])('makes %s playable', async (_name, make, claimed, size) => {
    const { asset } = await converted(await make(), claimed);
    expect(asset).toMatchObject({
      ...{ status: 'ready', mimeType: 'video/mp4', convertedFrom: claimed },
      ...size,
    });
    expect(asset?.durationMs).toBeGreaterThan(900);
    expect(asset?.durationMs).toBeLessThan(2_300);
  });

  it('keeps a phone video upright', async () => {
    const bytes = await rotatedVideo(['-c:v', 'mpeg4']);
    const { asset } = await converted(bytes, 'video/mp4');
    expect(asset).toMatchObject({ status: 'ready', width: 360, height: 640 });
  });

  it('makes a video of a GIF that moves, and an image of one that does not', async () => {
    const still = await processed(await picture(90, 90).gif().toBuffer(), 'image/gif');
    expect(still.asset).toMatchObject({ status: 'ready', mimeType: 'image/webp', width: 90 });
    const moving = await converted(
      await video({ extension: 'gif', size: '120x80', rate: 5, codec: [], audio: ['-an'] }),
      'image/gif',
    );
    expect(moving.asset).toMatchObject({ status: 'ready', mimeType: 'video/mp4', width: 120 });
  });

  it.each<[string, () => Promise<Buffer>, UploadMimeType]>([
    ['TIFF', () => picture().tiff().toBuffer(), 'image/tiff'],
    ['AVIF', () => picture().avif().toBuffer(), 'image/avif'],
  ])('makes an image of %s', async (_name, make, claimed) => {
    const { asset } = await processed(await make(), claimed);
    expect(asset).toMatchObject({
      ...{ status: 'ready', mimeType: 'image/webp', convertedFrom: claimed },
      ...{ width: 640, height: 360 },
    });
  });

  it('draws a small logo sharply, without the files that it asks for', async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"
      width="100" height="50"><rect width="50" height="50" fill="#ff0000"/>
      <image xlink:href="/etc/hostname" width="50" height="50"/>
      <!-- ${Math.random()} --></svg>`;
    const { ref, asset } = await processed(Buffer.from(svg), 'image/svg+xml');
    expect(asset).toMatchObject({ status: 'ready', mimeType: 'image/webp', width: 2048 });
    const { channels } = await sharp(await contents(ref)).stats();
    // The left half is there, and the right half stayed transparent.
    expect(channels[3]?.mean).toBeCloseTo(127.5, 0);
  });

  it('makes an image of every page, in a folder', async () => {
    const owner = await newTenant();
    const parent = await db.mediaFolder.create({ data: { tenantId: owner, name: 'Zaal' } });
    const place = async (ref: MediaRef) => {
      await db.mediaAsset.update({ where: { id: ref.assetId }, data: { folderId: parent.id } });
      await processor.process(ref);
    };
    // Two pages are the same, and somebody uploads the document again.
    const bytes = pdf(['Soep', 'Vis', 'Vis']);
    const refs = [
      await uploaded(bytes, 'application/pdf', owner),
      await uploaded(bytes, 'application/pdf', owner),
    ];
    for (const ref of refs) await place(ref);
    const folders = await db.mediaFolder.findMany({
      where: { tenantId: owner, parentId: parent.id },
      include: { media: { include: { files: true }, orderBy: { id: 'desc' } } },
      orderBy: { name: 'asc' },
    });
    expect(folders.map(({ name }) => name)).toEqual(['Test', 'Test (2)']);
    expect(folders[0]?.media).toMatchObject(
      ['Test 1', 'Test 2', 'Test 3'].map((name) => ({
        ...{ name, status: 'ready', mimeType: 'image/webp', convertedFrom: 'application/pdf' },
        ...{ width: 1920, height: 1080 },
      })),
    );
    expect(folders[0]?.media[0]?.id).toBe(refs[0]?.assetId);
    const page = await sharp(await contents(refs[0] as MediaRef)).stats();
    expect(page.channels[0]?.min).toBeLessThan(30);
  });

  it('asks the converter for Office files', async () => {
    const toPdf = vi.spyOn(documents, 'toPdf').mockImplementationOnce(async (_file, _type, out) => {
      await writeFile(out, pdf(['Kaart']));
    });
    const { asset } = await processed(Buffer.from(`PK\x03\x04${Math.random()}`), DOCX);
    expect(toPdf).toHaveBeenCalledOnce();
    expect(asset).toMatchObject({
      ...{ status: 'ready', name: 'Test', folderId: null },
      ...{ mimeType: 'image/webp', convertedFrom: DOCX },
    });
  });

  it('refuses what no longer fits in the storage', async () => {
    const owner = await newTenant();
    await db.mediaAsset.create({
      data: {
        ...{ tenantId: owner, name: 'Vol', mimeType: 'video/mp4', status: 'failed' },
        sizeBytes: BigInt(DEFAULT_STORAGE_GB) * BigInt(GB) - 2_000n,
      },
    });
    const { ref, asset } = await processed(pdf(['Soep', 'Vis']), 'application/pdf', owner);
    expect(asset).toMatchObject({ status: 'rejected', rejectionReason: 'storage_full' });
    expect(await db.mediaAsset.count({ where: { tenantId: owner } })).toBe(2);
    expect(await stored(ref)).toEqual([false, false, false]);
  });
});

describe('music', () => {
  it.each([
    ['mp3', 'audio/mpeg'],
    ['m4a', 'audio/mp4'],
    ['aac', 'audio/aac'],
    ['wav', 'audio/wav'],
    ['flac', 'audio/flac'],
    ['ogg', 'audio/ogg'],
  ] as const)('of type %s becomes one kind of file, without a picture', async (extension, type) => {
    const { ref, asset } = await processed(await sound(extension), type);
    expect(asset).toMatchObject({
      ...{ status: 'ready', mimeType: 'audio/mp4', convertedFrom: type },
      ...{ width: 0, height: 0 },
    });
    expect(asset?.durationMs).toBeGreaterThan(1_900);
    expect(asset?.durationMs).toBeLessThan(2_200);
    expect(asset?.files.map(({ kind }) => kind)).not.toContain('thumbnail');
    const bytes = await (
      await fetch(await storage.signDownload(mediaKey(ref, 'original')))
    ).arrayBuffer();
    // The title of the song was in the upload.
    expect(Buffer.from(bytes).includes('Geheime titel')).toBe(false);
  });
});

describe('fonts', () => {
  it('are kept as they are', async () => {
    const directory = path.dirname(
      createRequire(import.meta.url).resolve('@fontsource/inter/package.json'),
    );
    const bytes = await readFile(path.join(directory, 'files/inter-latin-400-normal.woff2'));
    const { ref, asset } = await processed(bytes, 'font/woff2');
    expect(asset).toMatchObject({ status: 'ready', mimeType: 'font/woff2', width: 0 });
    expect(asset?.files.map(({ kind }) => kind)).toEqual(['original']);
    expect((await contents(ref)).equals(bytes)).toBe(true);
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
