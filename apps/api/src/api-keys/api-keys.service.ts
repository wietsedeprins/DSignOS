import {
  API_KEY_PREFIX,
  type ApiKey,
  type ApiKeyAccess,
  type CreateApiKey,
  type CreatedApiKey,
  MAX_API_KEYS,
} from '@dsignos/contracts';
import type { Prisma, PrismaClient } from '@dsignos/database';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { createToken, DAY, hashToken, inFuture } from '../identity/tokens.js';

const WITH_MAKER = {
  membership: { select: { user: { select: { id: true, displayName: true } } } },
} satisfies Prisma.ApiKeyInclude;
type KeyRow = Prisma.ApiKeyGetPayload<{ include: typeof WITH_MAKER }>;

/** Keys of a customer for an assistant or other software. */
@Injectable()
export class ApiKeysService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  async list(tenantId: string): Promise<ApiKey[]> {
    const rows = await this.db.apiKey.findMany({
      where: { tenantId },
      include: WITH_MAKER,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    return rows.map(toApiKey);
  }

  async create(
    context: TenantContext,
    { name, access, days }: CreateApiKey,
  ): Promise<CreatedApiKey> {
    const { tenantId, userId } = context;
    const key = `${API_KEY_PREFIX}${createToken().token}`;
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM tenants WHERE id = ${tenantId}::uuid FOR UPDATE`;
      if ((await tx.apiKey.count({ where: { tenantId } })) >= MAX_API_KEYS) {
        throw new ConflictException(`An organisation can have at most ${MAX_API_KEYS} keys.`);
      }
      const row = await tx.apiKey.create({
        data: {
          ...{ tenantId, userId, name, access, expiresAt: inFuture(days * DAY) },
          ...{ keyHash: hashToken(key), ending: key.slice(-4) },
        },
        include: WITH_MAKER,
      });
      await this.audit.record(tx, context, {
        action: 'api_key.created',
        resourceType: 'api_key',
        resourceId: row.id,
        metadata: { name, access, days },
      });
      return { ...toApiKey(row), key };
    });
  }

  /** It stops at once. */
  async revoke(context: TenantContext, id: string): Promise<void> {
    const { tenantId } = context;
    await this.db.$transaction(async (tx) => {
      const { count } = await tx.apiKey.deleteMany({ where: { tenantId, id } });
      if (count === 0) throw new NotFoundException('This key does not exist.');
      await this.audit.record(tx, context, {
        action: 'api_key.revoked',
        resourceType: 'api_key',
        resourceId: id,
      });
    });
  }
}

function toApiKey({ membership: { user }, ...row }: KeyRow): ApiKey {
  return {
    ...{ id: row.id, name: row.name, access: row.access as ApiKeyAccess, ending: row.ending },
    createdBy: { id: user.id, name: user.displayName },
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  };
}
