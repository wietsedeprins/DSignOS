import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, open, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { lockTenant, monthAt, storageLimit, usedStorage } from '@dsignos/billing';
import {
  type AudioMimeType,
  type FontMimeType,
  fontMimeTypeSchema,
  MAX_FOLDER_DEPTH,
  MAX_FOLDERS,
  MAX_MEDIA_BYTES,
  mediaKindOf,
  type MediaMimeType,
  type UploadMimeType,
} from '@dsignos/contracts';
import { type Database, Prisma, type PrismaClient } from '@dsignos/database';
import { mediaKey, MediaQueue, type MediaRef, MediaStorage, uploadKey } from '@dsignos/server-kit';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { DATABASE } from '../database.js';
import { convertAudio, secondsOf } from './audio.js';
import { DOCUMENT_CONVERTER, type DocumentConverter, drawPages } from './document.js';
import { inspectFont } from './font.js';
import {
  convertImage,
  type Inspection,
  inspectImage,
  isAnimated,
  isShown,
  THUMBNAIL_MIME_TYPE,
} from './image.js';
import { MALWARE_SCANNER, type MalwareScanner } from './malware-scanner.js';
import { MediaRejection } from './rejection.js';
import { SNIFF_BYTES, sniffMimeType } from './sniff.js';
import { convertVideo, inspectVideo, probeVideo, repackVideo } from './video.js';

/** Something that a player can use, which can be the upload itself. */
interface Result {
  file: string;
  mimeType: MediaMimeType | FontMimeType | AudioMimeType;
  inspection: Inspection;
}

/** One result with the media that it becomes. Only a document gives more than one. */
interface Finished extends Result {
  ref: MediaRef;
  sizeBytes: number;
  sha256: string;
  isConverted: boolean;
}

interface Upload {
  type: UploadMimeType;
  scanResult: 'clean' | 'not_scanned';
}

type Asset = Pick<
  Prisma.MediaAssetGetPayload<object>,
  'name' | 'mimeType' | 'folderId' | 'uploadedById' | 'sizeBytes'
>;

/** Longer than a song. */
const LONG_SOUND = 10 * 60;

/** A video or a long mix that has to be converted waits for its own queue. */
export type Lane = 'check' | 'convert';

/**
 * Turns an upload into media that a player can trust. The bytes that were checked are the bytes
 * that are stored: the worker writes them to a place where no browser can. Every step can be
 * repeated, because a job can run twice.
 */
@Injectable()
export class MediaProcessor {
  private readonly logger = new Logger(MediaProcessor.name);

  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly storage: MediaStorage,
    private readonly queue: MediaQueue,
    @Inject(MALWARE_SCANNER) private readonly scanner: MalwareScanner,
    @Inject(DOCUMENT_CONVERTER) private readonly documents: DocumentConverter,
  ) {}

  async process(ref: MediaRef, lane: Lane = 'check'): Promise<void> {
    const asset = await this.db.mediaAsset.findUnique({
      where: { tenantId_id: { tenantId: ref.tenantId, id: ref.assetId } },
      select: {
        ...{ status: true, name: true, mimeType: true, folderId: true, uploadedById: true },
        sizeBytes: true,
      },
    });
    if (asset?.status === 'processing') {
      const directory = await mkdtemp(path.join(tmpdir(), 'dsignos-media-'));
      try {
        const isDone = await this.checkAndStore(ref, asset, directory, lane);
        if (!isDone) return await this.queue.convert(ref);
      } catch (error) {
        if (!(error instanceof MediaRejection)) throw error;
        await this.reject(ref, error);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }
    // A new attempt still needs the upload.
    if (asset?.status === 'uploading' || asset?.status === 'failed') return;
    // Reached after success, after a rejection, and when an earlier run stopped just before this.
    await this.storage.delete(uploadKey(ref));
  }

  /** Removes everything of deleted media, and its row last: until then it can be repeated. */
  async purge(ref: MediaRef): Promise<void> {
    const where = { tenantId: ref.tenantId, id: ref.assetId, status: 'deleted' };
    if ((await this.db.mediaAsset.count({ where })) === 0) return;
    await this.deleteFiles(ref);
    await this.db.mediaAsset.deleteMany({ where });
  }

  /** After the last attempt. The upload stays in storage, so that a user can try again. */
  async markFailed({ tenantId, assetId }: MediaRef): Promise<void> {
    await this.db.mediaAsset.updateMany({
      where: { tenantId, id: assetId, status: 'processing' },
      data: { status: 'failed' },
    });
  }

  /** False when this belongs in the queue for conversions. */
  private async checkAndStore(
    ref: MediaRef,
    asset: Asset,
    directory: string,
    lane: Lane,
  ): Promise<boolean> {
    const file = path.join(directory, 'file');
    await this.storage.download(uploadKey(ref), file);
    const upload = await this.check(file, asset.mimeType);
    const results = await this.convert(ref, file, upload.type, directory, lane);
    if (!results) return false;

    const finished: Finished[] = [];
    for (const [index, result] of results.entries()) {
      const { size: sizeBytes } = await stat(result.file);
      if (sizeBytes > MAX_MEDIA_BYTES[mediaKindOf(result.mimeType)]) {
        throw new MediaRejection('too_large');
      }
      const sha256 = await sha256Of(result.file);
      const isConverted = result.file !== file;
      finished.push({ ...result, ref: pageOf(ref, index), sizeBytes, sha256, isConverted });
    }
    for (const { sha256 } of finished) await this.refuseDuplicate(ref, sha256);
    try {
      for (const it of finished) await this.store(it);
      await this.markReady(ref, asset, upload, finished);
    } catch (error) {
      // Nobody would ever find the pages of a document that is not there.
      for (const page of finished.slice(1)) await this.deleteFiles(page.ref);
      if (!isUniqueViolation(error)) throw error;
      // The same file was uploaded twice at once, and the other one was ready first.
      for (const { sha256 } of finished) await this.refuseDuplicate(ref, sha256);
      throw error;
    }
    return true;
  }

  private async check(file: string, claimed: string): Promise<Upload> {
    const scanResult = await this.scanner.scan(file);
    if (scanResult === 'infected') throw new MediaRejection('malware');
    const type = sniffMimeType(await readHead(file), claimed);
    if (!type) throw new MediaRejection('unsupported_type');
    // The limits and the permission were checked against the claimed type, and a file can pose.
    const apart = (it: string) => ['font', 'audio'].find((kind) => it.startsWith(`${kind}/`));
    if (apart(type) !== apart(claimed)) throw new MediaRejection('unsupported_type');
    const { size } = await stat(file);
    if (size > MAX_MEDIA_BYTES[mediaKindOf(type)]) throw new MediaRejection('too_large');
    return { type, scanResult };
  }

  /** Null when it takes long and this is not the place for that. */
  private async convert(
    ref: MediaRef,
    file: string,
    type: UploadMimeType,
    directory: string,
    lane: Lane,
  ): Promise<Result[] | null> {
    const kind = mediaKindOf(type);
    if (kind === 'font') {
      const mimeType = fontMimeTypeSchema.parse(type);
      await inspectFont(file, mimeType);
      const inspection = { width: 0, height: 0, durationMs: null, thumbnail: null };
      return [{ file, mimeType, inspection }];
    }
    if (kind === 'document') {
      let pdf = file;
      if (type !== 'application/pdf') {
        pdf = path.join(directory, 'document.pdf');
        await this.documents.toPdf(file, type, pdf);
      }
      const pages = await drawPages(pdf, directory, (page) => pageOf(ref, page - 1).assetId);
      return Promise.all(pages.map(async (page) => imageResult(page, 'image/webp')));
    }
    if (kind === 'audio') {
      const seconds = await secondsOf(file, type);
      if (seconds > LONG_SOUND && lane === 'check') return null;
      const out = path.join(directory, 'converted.m4a');
      await convertAudio(file, type, seconds, out);
      const mimeType = 'audio/mp4';
      const durationMs = Math.round((await secondsOf(out, mimeType)) * 1000);
      const inspection = { width: 0, height: 0, durationMs, thumbnail: null };
      return [{ file: out, mimeType, inspection }];
    }
    if (kind === 'video' || (type === 'image/gif' && (await isAnimated(file)))) {
      const video = await this.toVideo(file, type, directory, lane);
      return video && [video];
    }
    if (isShown(type)) return [await imageResult(file, type)];
    const out = path.join(directory, 'converted.webp');
    await convertImage(file, type, out);
    return [await imageResult(out, 'image/webp')];
  }

  private async toVideo(
    file: string,
    type: UploadMimeType,
    directory: string,
    lane: Lane,
  ): Promise<Result | null> {
    const facts = await probeVideo(file, type);
    const mimeType = 'video/mp4';
    if (type === mimeType && facts.playable) {
      return { file, mimeType, inspection: await inspectVideo(file, facts) };
    }
    if (!facts.playable && lane === 'check') return null;
    const out = path.join(directory, 'converted.mp4');
    if (facts.playable) await repackVideo(file, type, out);
    else await convertVideo(file, type, facts, out);
    const converted = await probeVideo(out, mimeType);
    if (!converted.playable) throw new Error('The converted video cannot be played');
    return { file: out, mimeType, inspection: await inspectVideo(out, converted) };
  }

  private async store({ ref, file, mimeType, inspection }: Finished): Promise<void> {
    await this.storage.uploadFile(mediaKey(ref, 'original'), file, mimeType);
    const { thumbnail } = inspection;
    if (!thumbnail) return;
    await this.storage.uploadBytes(
      mediaKey(ref, 'thumbnail'),
      thumbnail.bytes,
      THUMBNAIL_MIME_TYPE,
    );
  }

  private async refuseDuplicate({ tenantId, assetId }: MediaRef, sha256: string): Promise<void> {
    const twin = await this.db.mediaAsset.findFirst({
      where: { tenantId, sha256, id: { not: assetId } },
      select: { id: true },
    });
    if (twin) throw new MediaRejection('duplicate', twin.id);
  }

  private async markReady(
    ref: MediaRef,
    asset: Asset,
    { type, scanResult }: Upload,
    finished: Finished[],
  ): Promise<void> {
    const { tenantId, assetId } = ref;
    const saved = await this.db.$transaction(async (tx) => {
      await lockTenant(tx, tenantId);
      const wanted = { tenantId, id: assetId, status: 'processing' };
      if ((await tx.mediaAsset.count({ where: wanted })) === 0) return false;
      const size = finished.reduce((sum, it) => sum + it.sizeBytes, 0);
      await requireRoom(tx, tenantId, size - Number(asset.sizeBytes));
      const pages = finished.length > 1 ? await placePages(tx, tenantId, asset) : null;
      for (const [index, page] of finished.entries()) {
        const { mimeType, sizeBytes, sha256, inspection } = page;
        const { width, height, durationMs } = inspection;

        const data = {
          ...{ status: 'ready', mimeType, sizeBytes, sha256, width, height, durationMs },
          ...{ scanResult, convertedFrom: page.isConverted ? type : null },
          ...(pages && { folderId: pages.folderId, name: pages.nameOf(index, finished.length) }),
        };
        if (index === 0) {
          const { count } = await tx.mediaAsset.updateMany({ where: wanted, data });
          if (count === 0) return false;
        } else {
          const { uploadedById } = asset;
          await tx.mediaAsset.create({
            data: { name: asset.name, ...data, tenantId, id: page.ref.assetId, uploadedById },
          });
        }
        await tx.mediaFile.createMany({ data: filesOf(page) });
      }
      return true;
    });
    if (saved) return;
    for (const page of finished.slice(1)) await this.deleteFiles(page.ref);
    await this.cleanUpAfterDeletion(ref);
  }

  /** Somebody deleted the media while it was checked, maybe after its files were removed. */
  private async cleanUpAfterDeletion(ref: MediaRef): Promise<void> {
    const asset = await this.db.mediaAsset.findUnique({
      where: { tenantId_id: { tenantId: ref.tenantId, id: ref.assetId } },
      select: { status: true },
    });
    if (!asset || asset.status === 'deleted') await this.deleteFiles(ref);
  }

  private async reject(ref: MediaRef, { reason, duplicateOfId }: MediaRejection): Promise<void> {
    // Only there when a twin became ready while this one was being stored.
    await this.storage.delete(mediaKey(ref, 'original'), mediaKey(ref, 'thumbnail'));
    await this.db.mediaAsset.updateMany({
      where: { tenantId: ref.tenantId, id: ref.assetId, status: 'processing' },
      data: { status: 'rejected', rejectionReason: reason, duplicateOfId },
    });
    this.logger.log(`Media ${ref.assetId} rejected: ${reason}`);
  }

  private async deleteFiles(ref: MediaRef): Promise<void> {
    await this.storage.delete(
      uploadKey(ref),
      mediaKey(ref, 'original'),
      mediaKey(ref, 'thumbnail'),
    );
  }
}

async function readHead(file: string): Promise<Buffer> {
  const handle = await open(file);
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(SNIFF_BYTES), 0, SNIFF_BYTES, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function sha256Of(file: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

async function imageResult(file: string, mimeType: MediaMimeType): Promise<Result> {
  return { file, mimeType, inspection: await inspectImage(file, mimeType) };
}

/**
 * The media that a page becomes: the upload itself, and then ids just below it. Lists show the
 * highest id first, so the pages are in order, and a second attempt gives the same ids.
 */
function pageOf({ tenantId, assetId }: MediaRef, index: number): MediaRef {
  const id = (BigInt(`0x${assetId.replaceAll('-', '')}`) - BigInt(index))
    .toString(16)
    .padStart(32, '0');
  return { tenantId, assetId: id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5') };
}

/** The upload already counts, so only what came on top of it needs room. */
async function requireRoom(tx: Database, tenantId: string, extra: number): Promise<void> {
  if (extra <= 0) return;
  const [used, limit] = [
    await usedStorage(tx, tenantId),
    await storageLimit(tx, tenantId, monthAt(new Date())),
  ];
  if (used + extra > limit) throw new MediaRejection('storage_full');
}

/** The pages of a document go together in a new folder with its name, if that still fits. */
async function placePages(tx: Database, tenantId: string, { name, folderId }: Asset) {
  const nameOf = (index: number, count: number) =>
    `${name.slice(0, 115)} ${String(index + 1).padStart(String(count).length, '0')}`;
  const all = await tx.mediaFolder.findMany({
    where: { tenantId },
    select: { id: true, parentId: true, name: true },
  });
  let depth = 0;
  for (let at = folderId; at !== null; depth++) {
    at = all.find(({ id }) => id === at)?.parentId ?? null;
  }
  if (depth >= MAX_FOLDER_DEPTH || all.length >= MAX_FOLDERS) return { folderId, nameOf };
  const taken = new Set(
    all.filter(({ parentId }) => parentId === folderId).map((it) => it.name.toLowerCase()),
  );
  let title = name;
  for (let n = 2; taken.has(title.toLowerCase()); n++) title = `${name.slice(0, 110)} (${n})`;
  const folder = await tx.mediaFolder.create({
    data: { tenantId, parentId: folderId, name: title },
  });
  return { folderId: folder.id, nameOf };
}

function filesOf({ ref, mimeType, sizeBytes, sha256, inspection }: Finished) {
  const { width, height, thumbnail } = inspection;
  const files: Prisma.MediaFileCreateManyInput[] = [
    {
      ...{ ...ref, kind: 'original', objectKey: mediaKey(ref, 'original') },
      ...{ mimeType, sizeBytes, sha256, width, height },
    },
  ];
  if (thumbnail) {
    files.push({
      ...{ ...ref, kind: 'thumbnail', objectKey: mediaKey(ref, 'thumbnail') },
      ...{ mimeType: THUMBNAIL_MIME_TYPE, sizeBytes: thumbnail.bytes.length },
      sha256: createHash('sha256').update(thumbnail.bytes).digest('hex'),
      ...{ width: thumbnail.width, height: thumbnail.height },
    });
  }
  return files;
}
