import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, open, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { MAX_MEDIA_BYTES, mediaKindOf, type MediaMimeType } from '@dsignos/contracts';
import { Prisma, type PrismaClient } from '@dsignos/database';
import { mediaKey, type MediaRef, MediaStorage, uploadKey } from '@dsignos/server-kit';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { DATABASE } from '../database.js';
import { type Inspection, inspectImage, THUMBNAIL_MIME_TYPE } from './image.js';
import { MALWARE_SCANNER, type MalwareScanner } from './malware-scanner.js';
import { MediaRejection } from './rejection.js';
import { SNIFF_BYTES, sniffMimeType } from './sniff.js';
import { inspectVideo } from './video.js';

interface CheckedFile extends Inspection {
  mimeType: MediaMimeType;
  sizeBytes: number;
  sha256: string;
  scanResult: 'clean' | 'not_scanned';
}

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
    @Inject(MALWARE_SCANNER) private readonly scanner: MalwareScanner,
  ) {}

  async process(ref: MediaRef): Promise<void> {
    const asset = await this.db.mediaAsset.findUnique({
      where: { tenantId_id: { tenantId: ref.tenantId, id: ref.assetId } },
      select: { status: true },
    });
    if (asset?.status === 'processing') {
      const directory = await mkdtemp(path.join(tmpdir(), 'dsignos-media-'));
      try {
        await this.checkAndStore(ref, path.join(directory, 'file'));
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

  private async checkAndStore(ref: MediaRef, file: string): Promise<void> {
    await this.storage.download(uploadKey(ref), file);
    const checked = await this.check(file);
    await this.refuseDuplicate(ref, checked.sha256);
    await this.storage.uploadFile(mediaKey(ref, 'original'), file, checked.mimeType);
    const { thumbnail } = checked;
    await this.storage.uploadBytes(
      mediaKey(ref, 'thumbnail'),
      thumbnail.bytes,
      THUMBNAIL_MIME_TYPE,
    );
    try {
      await this.markReady(ref, checked);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // The same file was uploaded twice at once, and the other one was ready first.
      await this.refuseDuplicate(ref, checked.sha256);
      throw error;
    }
  }

  private async check(file: string): Promise<CheckedFile> {
    const scanResult = await this.scanner.scan(file);
    if (scanResult === 'infected') throw new MediaRejection('malware');
    const mimeType = sniffMimeType(await readHead(file));
    if (!mimeType) throw new MediaRejection('unsupported_type');
    const { size: sizeBytes } = await stat(file);
    // The limit was checked against the claimed type, and an image can pose as a video.
    if (sizeBytes > MAX_MEDIA_BYTES[mediaKindOf(mimeType)]) throw new MediaRejection('too_large');
    const inspection =
      mimeType === 'video/mp4' ? await inspectVideo(file) : await inspectImage(file, mimeType);
    return { ...inspection, mimeType, sizeBytes, sha256: await sha256Of(file), scanResult };
  }

  private async refuseDuplicate({ tenantId, assetId }: MediaRef, sha256: string): Promise<void> {
    const twin = await this.db.mediaAsset.findFirst({
      where: { tenantId, sha256, id: { not: assetId } },
      select: { id: true },
    });
    if (twin) throw new MediaRejection('duplicate', twin.id);
  }

  private async markReady(ref: MediaRef, checked: CheckedFile): Promise<void> {
    const { tenantId, assetId } = ref;
    const { thumbnail, durationMs, scanResult, ...original } = checked;
    const saved = await this.db.$transaction(async (tx) => {
      const { count } = await tx.mediaAsset.updateMany({
        where: { tenantId, id: assetId, status: 'processing' },
        data: { status: 'ready', ...original, durationMs, scanResult },
      });
      if (count === 0) return false;
      await tx.mediaFile.createMany({
        data: [
          {
            tenantId,
            assetId,
            kind: 'original',
            objectKey: mediaKey(ref, 'original'),
            ...original,
          },
          {
            tenantId,
            assetId,
            kind: 'thumbnail',
            objectKey: mediaKey(ref, 'thumbnail'),
            mimeType: THUMBNAIL_MIME_TYPE,
            sizeBytes: thumbnail.bytes.length,
            sha256: createHash('sha256').update(thumbnail.bytes).digest('hex'),
            width: thumbnail.width,
            height: thumbnail.height,
          },
        ],
      });
      return true;
    });
    if (!saved) await this.cleanUpAfterDeletion(ref);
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
