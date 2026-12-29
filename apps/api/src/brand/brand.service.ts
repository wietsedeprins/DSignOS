import { type Brand, type Font, isBuiltInFont, type SaveBrand } from '@dsignos/contracts';
import type { PrismaClient } from '@dsignos/database';
import { MediaStorage } from '@dsignos/server-kit';
import { Inject, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { requireMedia } from '../content/usage.js';
import { DATABASE } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { MEDIA_FILES, MediaService } from '../media/media.service.js';

@Injectable()
export class BrandService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly media: MediaService,
    private readonly storage: MediaStorage,
    private readonly audit: AuditService,
  ) {}

  async get(tenantId: string): Promise<Brand> {
    const [brand, fonts] = await Promise.all([
      this.db.brand.findUnique({
        where: { tenantId },
        include: { logo: { include: MEDIA_FILES } },
      }),
      this.db.mediaAsset.findMany({
        where: { tenantId, status: 'ready', mimeType: { startsWith: 'font/' } },
        select: { id: true, name: true, files: MEDIA_FILES.files },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
    ]);
    return {
      colors: brand?.colors ?? [],
      logo: brand?.logo ? await this.media.toMedia(brand.logo) : null,
      headingFont: (brand?.headingFont ?? 'montserrat') as Font,
      bodyFont: (brand?.bodyFont ?? 'inter') as Font,
      fonts: await Promise.all(
        fonts.flatMap(({ id, name, files }) =>
          files
            .filter(({ kind }) => kind === 'original')
            .map(async ({ objectKey }) => ({
              ...{ id, name, url: await this.storage.signDownload(objectKey) },
            })),
        ),
      ),
    };
  }

  async save(context: TenantContext, input: SaveBrand): Promise<Brand> {
    const { tenantId } = context;
    const { logoId, headingFont, bodyFont } = input;
    await this.db.$transaction(async (tx) => {
      await requireMedia(tx, tenantId, logoId === null ? [] : [logoId]);
      const own = [headingFont, bodyFont].filter((font) => !isBuiltInFont(font));
      await requireMedia(tx, tenantId, own, 'font');
      await tx.brand.upsert({
        where: { tenantId },
        create: { tenantId, ...input },
        update: input,
      });
      await this.audit.record(tx, context, {
        action: 'brand.updated',
        resourceType: 'tenant',
        resourceId: tenantId,
      });
    });
    return this.get(tenantId);
  }
}
