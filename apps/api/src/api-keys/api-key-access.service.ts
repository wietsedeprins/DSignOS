import {
  API_KEY_PERMISSIONS,
  type ApiKeyAccess,
  ROLE_PERMISSIONS,
  type TenantRole,
} from '@dsignos/contracts';
import type { PrismaClient } from '@dsignos/database';
import { Inject, Injectable } from '@nestjs/common';
import { DATABASE } from '../database.js';
import type { TenantContext } from '../identity/access.js';
import { hashToken, inFuture, MINUTE } from '../identity/tokens.js';
import { OPEN_TENANT_STATUSES } from '../tenants/tenant-status.js';

/** Not at every request, because that would be a write for each of them. */
const REMEMBER_USE_EVERY = 5 * MINUTE;

/** Decides what a key may do at this moment. */
@Injectable()
export class ApiKeyAccessService {
  constructor(@Inject(DATABASE) private readonly db: PrismaClient) {}

  /**
   * The rights are those of the key that the member who made it has now. Whoever gets another role or
   * leaves takes the rights of the key along.
   */
  async authenticate(key: string): Promise<TenantContext | null> {
    const found = await this.db.apiKey.findFirst({
      where: {
        ...{ keyHash: hashToken(key), expiresAt: { gt: new Date() } },
        tenant: { status: { in: OPEN_TENANT_STATUSES } },
      },
      include: { membership: { select: { role: true } } },
    });
    if (!found) return null;
    const { id, tenantId, userId } = found;
    await this.db.apiKey.updateMany({
      where: {
        ...{ id, tenantId },
        OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: inFuture(-REMEMBER_USE_EVERY) } }],
      },
      data: { lastUsedAt: new Date() },
    });
    const role = found.membership.role as TenantRole;
    const permissions = API_KEY_PERMISSIONS[found.access as ApiKeyAccess].filter((permission) =>
      ROLE_PERMISSIONS[role].includes(permission),
    );
    return { tenantId, userId, role, permissions, supportReason: null, apiKeyId: id };
  }
}
