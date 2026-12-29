import {
  MAX_FOLDER_DEPTH,
  MAX_FOLDERS,
  type MediaFolder,
  type SaveMediaFolder,
} from '@dsignos/contracts';
import { lockTenant } from '@dsignos/billing';
import { type Database, Prisma, type PrismaClient } from '@dsignos/database';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database.js';
import type { TenantContext } from '../identity/access.js';

const COUNTED = {
  _count: {
    select: {
      media: { where: { archivedAt: null, status: { notIn: ['uploading', 'deleted'] } } },
    },
  },
} satisfies Prisma.MediaFolderInclude;

/** Checks that it exists, and keeps it from being deleted until this transaction ends. */
export async function requireFolder(tx: Database, tenantId: string, id: string): Promise<void> {
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 FROM media_folders WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
    FOR SHARE`;
  if (rows.length === 0) throw new BadRequestException('This folder does not exist.');
}

@Injectable()
export class FoldersService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string): Promise<MediaFolder[]> {
    const rows = await this.db.mediaFolder.findMany({
      where: { tenantId },
      include: COUNTED,
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toFolder);
  }

  async create(context: TenantContext, input: SaveMediaFolder): Promise<MediaFolder> {
    return this.save(context, null, input);
  }

  /** Also moves it, with everything in it. */
  async update(context: TenantContext, id: string, input: SaveMediaFolder): Promise<MediaFolder> {
    return this.save(context, id, input);
  }

  async remove(context: TenantContext, id: string): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      await lockTenant(tx, tenantId);
      // Users no longer see what was deleted, so that must not keep the folder.
      await tx.mediaAsset.updateMany({
        where: { tenantId, folderId: id, status: 'deleted' },
        data: { folderId: null },
      });
      const locked = await tx.$queryRaw<unknown[]>`
        SELECT 1 FROM media_folders WHERE tenant_id = ${tenantId}::uuid AND id = ${id}::uuid
        FOR UPDATE`;
      if (locked.length === 0) throw notFound();
      const media = await tx.mediaAsset.count({ where: { tenantId, folderId: id } });
      const folders = await tx.mediaFolder.count({ where: { tenantId, parentId: id } });
      if (media + folders > 0) throw new ConflictException('This folder is not empty.');
      await tx.mediaFolder.delete({ where: { tenantId_id: { tenantId, id } } });
      await this.audit.record(tx, context, {
        action: 'media_folder.deleted',
        resourceType: 'media_folder',
        resourceId: id,
      });
    });
  }

  private async save(
    context: TenantContext,
    id: string | null,
    { name, parentId }: SaveMediaFolder,
  ): Promise<MediaFolder> {
    const { tenantId } = context;
    try {
      return await this.db.$transaction(async (tx) => {
        // Two moves at the same time could otherwise put two folders in each other.
        await lockTenant(tx, tenantId);
        const all = await tx.mediaFolder.findMany({
          where: { tenantId },
          select: { id: true, parentId: true },
        });
        if (id !== null && !all.some((it) => it.id === id)) throw notFound();
        if (id === null && all.length >= MAX_FOLDERS) {
          throw new ConflictException('There are too many folders.');
        }
        requireSoundPlace(all, id, parentId);
        const row =
          id === null
            ? await tx.mediaFolder.create({ data: { tenantId, name, parentId }, include: COUNTED })
            : await tx.mediaFolder.update({
                where: { tenantId_id: { tenantId, id } },
                data: { name, parentId },
                include: COUNTED,
              });
        await this.audit.record(tx, context, {
          action: id === null ? 'media_folder.created' : 'media_folder.updated',
          resourceType: 'media_folder',
          resourceId: row.id,
        });
        return toFolder(row);
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('There is a folder with this name here already.');
      }
      throw error;
    }
  }
}

type Place = Pick<MediaFolder, 'id' | 'parentId'>;

/** Not in itself, not in something of somebody else, and not too deep, with all that is in it. */
function requireSoundPlace(all: Place[], id: string | null, parentId: string | null): void {
  const above: string[] = [];
  for (let at = parentId; at !== null;) {
    const folder = all.find((it) => it.id === at);
    if (!folder) throw new BadRequestException('The folder around it does not exist.');
    if (folder.id === id) throw new BadRequestException('A folder cannot be in itself.');
    above.push(folder.id);
    at = folder.parentId;
  }
  const heightOf = (folder: string | null): number =>
    folder === null
      ? 1
      : 1 + Math.max(0, ...all.filter((it) => it.parentId === folder).map((it) => heightOf(it.id)));
  if (above.length + heightOf(id) > MAX_FOLDER_DEPTH) {
    throw new BadRequestException(`Folders can be at most ${MAX_FOLDER_DEPTH} levels deep.`);
  }
}

function toFolder(row: Prisma.MediaFolderGetPayload<{ include: typeof COUNTED }>): MediaFolder {
  const { id, name, parentId, _count } = row;
  return { id, name, parentId, mediaCount: _count.media };
}

/** Also the answer for a folder of another tenant, so ids cannot be probed. */
function notFound(): NotFoundException {
  return new NotFoundException('This folder does not exist.');
}
