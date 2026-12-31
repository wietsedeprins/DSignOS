import {
  type CreateMedia,
  type Credit,
  creditSchema,
  extensionOf,
  MAX_FONTS,
  type Media,
  type MediaDetail,
  type MediaKind,
  mediaKindOf,
  type MediaQuery,
  type MediaStatus,
  type MediaUpload,
  type MoveMedia,
  type Page,
  type RejectionReason,
  type ScanResult,
  STORAGE_FULL,
  type UpdateMedia,
  type UploadMimeType,
} from '@dsignos/contracts';
import type { Prisma, PrismaClient } from '@dsignos/database';
import { lockTenant, monthAt, storageLimit, usedStorage } from '@dsignos/billing';
import {
  CodedException,
  MediaQueue,
  type MediaRef,
  MediaStorage,
  uploadKey,
} from '@dsignos/server-kit';
import {
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database.js';
import { mediaUsage, toWhen, whenColumn } from '../content/usage.js';
import type { TenantContext } from '../identity/access.js';
import { type Limit, RateLimiter } from '../identity/rate-limiter.js';
import { HOUR } from '../identity/tokens.js';
import { requireFeatures } from '../plan/features.js';
import { toPage } from '../validation.js';
import { requireFolder } from './folders.service.js';

const UPLOADS_PER_TENANT: Limit = { name: 'upload-tenant', max: 500, windowMs: HOUR };

/** What `toMedia` needs. */
export const MEDIA_FILES = {
  files: { select: { kind: true, objectKey: true } },
} satisfies Prisma.MediaAssetInclude;

export type MediaRow = Prisma.MediaAssetGetPayload<{ include: typeof MEDIA_FILES }>;

/** To a user, deleted media is gone at once. The worker still has to remove the files. */
const VISIBLE = { status: { not: 'deleted' } } satisfies Prisma.MediaAssetWhereInput;

const NO_FONTS = {
  NOT: { mimeType: { startsWith: 'font/' } },
} satisfies Prisma.MediaAssetWhereInput;

/** Fonts belong to the house style. To whoever may not change that, they do not exist here. */
const changeableBy = ({ permissions }: TenantContext) =>
  ({
    ...VISIBLE,
    ...(!permissions.includes('design:manage') && NO_FONTS),
  }) satisfies Prisma.MediaAssetWhereInput;

/** Types that start with something else than the kind that they are. */
const startOf = (kind: MediaKind) => (kind === 'document' ? 'application/' : `${kind}/`);

function ofKind(kind: MediaQuery['kind']): Prisma.MediaAssetWhereInput {
  if (kind === undefined) return NO_FONTS;
  const kinds: MediaKind[] = kind === 'shown' ? ['image', 'video'] : [kind];
  return { OR: kinds.map((it) => ({ mimeType: { startsWith: startOf(it) } })) };
}

/** What the database needs to know about a file before it arrives. */
type NewMedia = Pick<CreateMedia, 'name' | 'mimeType' | 'sizeBytes' | 'folderId'> & {
  credit?: Credit;
};

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);

  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly storage: MediaStorage,
    private readonly queue: MediaQueue,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
  ) {}

  /** Newest first. */
  async list(tenantId: string, query: MediaQuery): Promise<Page<Media>> {
    const { cursor, limit, search, tag, kind, folder, archived } = query;
    const rows = await this.db.mediaAsset.findMany({
      where: {
        tenantId,
        status: { notIn: ['uploading', 'deleted'] },
        archivedAt: archived ? { not: null } : null,
        ...(cursor && { id: { lt: cursor } }),
        ...(search && { name: { contains: escapeLike(search), mode: 'insensitive' } }),
        ...(tag && { tags: { has: tag } }),
        ...(folder && { folderId: folder === 'none' ? null : folder }),
        ...ofKind(kind),
      },
      include: MEDIA_FILES,
      orderBy: { id: 'desc' },
      take: limit + 1,
    });
    const page = toPage(
      rows,
      limit,
      (row) => row.id,
      (row) => this.toMedia(row),
    );
    return { items: await Promise.all(page.items), nextCursor: page.nextCursor };
  }

  /** Every tag that is in use, for the filter. */
  async tags(tenantId: string): Promise<string[]> {
    const rows = await this.db.$queryRaw<{ tag: string }[]>`
      SELECT DISTINCT unnest(tags) AS tag FROM media_assets
      WHERE tenant_id = ${tenantId}::uuid AND status NOT IN ('uploading', 'deleted')
      ORDER BY tag`;
    return rows.map(({ tag }) => tag);
  }

  async get(tenantId: string, id: string): Promise<MediaDetail> {
    const row = await this.db.mediaAsset.findUnique({
      where: { tenantId_id: { tenantId, id }, ...VISIBLE },
      include: MEDIA_FILES,
    });
    if (!row) throw notFound();
    const original = keyOf(row, 'original');
    const saveAs = `${row.name}.${extensionOf(row.mimeType as UploadMimeType)}`;
    const [media, previewUrl, downloadUrl, usedIn] = await Promise.all([
      this.toMedia(row),
      original ? this.storage.signDownload(original) : null,
      original ? this.storage.signDownload(original, { saveAs }) : null,
      mediaUsage(this.db, tenantId, id),
    ]);
    return {
      ...media,
      sha256: row.sha256,
      scanResult: row.scanResult as ScanResult | null,
      convertedFrom: row.convertedFrom as UploadMimeType | null,
      credit: creditSchema.nullable().parse(row.credit),
      previewUrl,
      downloadUrl,
      usedIn,
    };
  }

  /** The first step of an upload. The browser then sends the file straight to storage. */
  async create(context: TenantContext, input: CreateMedia): Promise<MediaUpload> {
    const { tenantId } = context;
    const { mimeType, sizeBytes } = input;
    const row = await this.reserve(context, input);
    const upload = await this.storage.signUpload(
      { tenantId, assetId: row.id },
      mimeType,
      sizeBytes,
    );
    return {
      media: await this.toMedia(row),
      upload: {
        url: upload.url,
        method: 'PUT',
        headers: upload.headers,
        expiresAt: upload.expiresAt.toISOString(),
      },
    };
  }

  /** A file that this server got somewhere itself. It is checked like any upload. */
  async add(
    context: TenantContext,
    bytes: Buffer,
    media: Omit<NewMedia, 'sizeBytes'>,
  ): Promise<Media> {
    const row = await this.reserve(context, { ...media, sizeBytes: bytes.length });
    const ref = { tenantId: context.tenantId, assetId: row.id };
    await this.storage.uploadBytes(uploadKey(ref), bytes, media.mimeType);
    await this.startProcessing(context, ref, 'uploading', 'media.uploaded');
    return this.find(ref.tenantId, row.id);
  }

  private async reserve(context: TenantContext, media: NewMedia): Promise<MediaRow> {
    const { tenantId, userId, permissions } = context;
    const { folderId = null, sizeBytes, ...data } = media;
    const isFont = mediaKindOf(media.mimeType) === 'font';
    if (isFont && !permissions.includes('design:manage')) {
      throw new ForbiddenException('Your role does not allow adding fonts.');
    }
    await this.limiter.consume(UPLOADS_PER_TENANT, tenantId);
    return this.db.$transaction(async (tx) => {
      // Uploads that start together must not each fit in the same free space.
      await lockTenant(tx, tenantId);
      const [used, limit] = await Promise.all([
        usedStorage(tx, tenantId),
        storageLimit(tx, tenantId, monthAt(new Date())),
      ]);
      if (used + sizeBytes > limit) {
        throw new CodedException(
          STORAGE_FULL,
          'There is not enough storage left for this file.',
          HttpStatus.CONFLICT,
        );
      }
      if (folderId !== null) await requireFolder(tx, tenantId, folderId);
      if (isFont) {
        const fonts = await tx.mediaAsset.count({
          where: { tenantId, ...VISIBLE, mimeType: { startsWith: 'font/' } },
        });
        if (fonts >= MAX_FONTS) throw new ConflictException('There are too many fonts.');
      }
      return tx.mediaAsset.create({
        data: { ...data, tenantId, uploadedById: userId, sizeBytes, folderId },
        include: MEDIA_FILES,
      });
    });
  }

  /** The browser says that the file has arrived. Safe to repeat when the answer got lost. */
  async completeUpload(context: TenantContext, id: string): Promise<Media> {
    const { tenantId } = context;
    const ref = { tenantId, assetId: id };
    const asset = await this.db.mediaAsset.findUnique({
      where: { tenantId_id: { tenantId, id }, ...VISIBLE },
      select: { status: true, sizeBytes: true },
    });
    if (!asset) throw notFound();
    if (asset.status === 'uploading') {
      if ((await this.storage.sizeOf(uploadKey(ref))) !== Number(asset.sizeBytes)) {
        throw new ConflictException('The file has not arrived completely. Upload it again.');
      }
      await this.startProcessing(context, ref, 'uploading', 'media.uploaded');
    }
    return this.find(tenantId, id);
  }

  async retry(context: TenantContext, id: string): Promise<Media> {
    const { tenantId } = context;
    const media = await this.find(tenantId, id);
    const ref = { tenantId, assetId: id };
    if (
      media.status !== 'failed' ||
      !(await this.startProcessing(context, ref, 'failed', 'media.processing_retried'))
    ) {
      throw new ConflictException('Only media that failed can be tried again.');
    }
    return this.find(tenantId, id);
  }

  async update(
    context: TenantContext,
    id: string,
    { archived, when, ...changes }: UpdateMedia,
  ): Promise<Media> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      if (when) await requireFeatures(tx, tenantId, ['smart_playlists']);
      const { count } = await tx.mediaAsset.updateMany({
        where: { tenantId, id, ...changeableBy(context) },
        data: {
          ...changes,
          ...(archived !== undefined && { archivedAt: archived ? new Date() : null }),
          ...(when !== undefined && { when: whenColumn(when) }),
        },
      });
      if (count === 0) throw notFound();
      const fields = Object.keys({ ...changes, ...(when !== undefined && { when }) });
      await this.audit.record(tx, context, {
        action: 'media.updated',
        resourceType: 'media',
        resourceId: id,
        metadata: { fields, ...(archived !== undefined && { archived }) },
      });
    });
    return this.find(tenantId, id);
  }

  async remove(context: TenantContext, id: string): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      const { count } = await tx.mediaAsset.updateMany({
        where: { tenantId, id, ...changeableBy(context) },
        // Without the checksum, the same file can be uploaded again right away.
        data: { status: 'deleted', sha256: null, folderId: null },
      });
      if (count === 0) throw notFound();
      // Only now: the change above waits for a playlist that is being saved with this media.
      if ((await mediaUsage(tx, tenantId, id)).length > 0) {
        throw new ConflictException('This media is still used somewhere.');
      }
      await this.audit.record(tx, context, {
        action: 'media.deleted',
        resourceType: 'media',
        resourceId: id,
      });
    });
    await this.enqueue(() => this.queue.purge({ tenantId, assetId: id }));
  }

  /** All or nothing. Media can be moved to no folder at all. */
  async move(context: TenantContext, { ids, folderId }: MoveMedia): Promise<void> {
    const { tenantId } = context;
    const wanted = [...new Set(ids)];
    await this.db.$transaction(async (tx) => {
      if (folderId !== null) await requireFolder(tx, tenantId, folderId);
      const { count } = await tx.mediaAsset.updateMany({
        where: { tenantId, id: { in: wanted }, ...VISIBLE, ...NO_FONTS },
        data: { folderId },
      });
      if (count < wanted.length) throw notFound();
      await this.audit.record(tx, context, {
        action: 'media.moved',
        resourceType: 'media_folder',
        ...(folderId !== null && { resourceId: folderId }),
        metadata: { count },
      });
    });
  }

  /** False when somebody else was first. */
  private async startProcessing(
    context: TenantContext,
    ref: MediaRef,
    from: MediaStatus,
    action: 'media.uploaded' | 'media.processing_retried',
  ): Promise<boolean> {
    const started = await this.db.$transaction(async (tx) => {
      const { count } = await tx.mediaAsset.updateMany({
        where: { tenantId: ref.tenantId, id: ref.assetId, status: from },
        data: { status: 'processing' },
      });
      if (count === 0) return false;
      await this.audit.record(tx, context, {
        action,
        resourceType: 'media',
        resourceId: ref.assetId,
      });
      return true;
    });
    if (started) await this.enqueue(() => this.queue.process(ref));
    return started;
  }

  /** The database already says what must happen, so the worker finds it later without this job. */
  private async enqueue(add: () => Promise<void>): Promise<void> {
    try {
      await add();
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'unknown';
      this.logger.error(`Media job not queued, maintenance will pick it up: ${reason}`);
    }
  }

  private async find(tenantId: string, id: string): Promise<Media> {
    const row = await this.db.mediaAsset.findUnique({
      where: { tenantId_id: { tenantId, id }, ...VISIBLE },
      include: MEDIA_FILES,
    });
    if (!row) throw notFound();
    return this.toMedia(row);
  }

  /** Also for others that show media, such as a playlist. */
  async toMedia(row: MediaRow): Promise<Media> {
    const thumbnail = keyOf(row, 'thumbnail');
    const mimeType = row.mimeType as UploadMimeType;
    return {
      id: row.id,
      name: row.name,
      tags: row.tags,
      status: row.status as MediaStatus,
      kind: mediaKindOf(mimeType),
      mimeType,
      sizeBytes: Number(row.sizeBytes),
      width: row.width,
      height: row.height,
      durationMs: row.durationMs,
      rejectionReason: row.rejectionReason as RejectionReason | null,
      duplicateOfId: row.duplicateOfId,
      archivedAt: row.archivedAt?.toISOString() ?? null,
      folderId: row.folderId,
      when: toWhen(row.when),
      thumbnailUrl: thumbnail ? await this.storage.signDownload(thumbnail) : null,
      createdAt: row.createdAt.toISOString(),
    };
  }
}

function keyOf({ files }: MediaRow, kind: 'original' | 'thumbnail'): string | undefined {
  return files.find((file) => file.kind === kind)?.objectKey;
}

/** Searching for "50%" must find that text, and not treat % as a wildcard. */
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, '\\$&');
}

/** Also the answer for media of another tenant, so ids cannot be probed. */
function notFound(): NotFoundException {
  return new NotFoundException('This media does not exist.');
}
