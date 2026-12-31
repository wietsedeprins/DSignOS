import {
  type CurrentTenant,
  currentTenantSchema,
  type CurrentUser,
  type Permission,
  SUPPORT_PERMISSIONS,
  type SupportSession,
  supportSessionSchema,
  type TenantRole,
} from '@dsignos/contracts';
import { ApiError, callApi } from './api';

export interface TenantAccess {
  tenant: CurrentTenant;
  permissions: readonly Permission[];
  /** Null in support mode, because staff are not members. */
  role: TenantRole | null;
  support: SupportSession | null;
}

/**
 * Finds out how the user may enter a customer. Returns null when staff must start support mode
 * first. This only decides what the dashboard shows: the API checks every request itself.
 */
export async function openTenant(
  { user, tenants }: CurrentUser,
  tenantId: string,
): Promise<TenantAccess | null> {
  const membership = tenants.find(({ id }) => id === tenantId);
  if (membership) {
    const { role, permissions } = membership;
    return { tenant: await fetchTenant(tenantId), role, permissions, support: null };
  }
  if (user.platformRole === 'user') throw new ApiError(403, 'Not a member.');
  const support = supportSessionSchema
    .array()
    .parse(await callApi('/platform/support-sessions'))
    .find((session) => session.tenantId === tenantId);
  if (!support) return null;
  const permissions = SUPPORT_PERMISSIONS[user.platformRole];
  return { tenant: await fetchTenant(tenantId), role: null, permissions, support };
}

async function fetchTenant(tenantId: string): Promise<CurrentTenant> {
  return currentTenantSchema.parse(await callApi('/tenants/current', 'GET', undefined, tenantId));
}
