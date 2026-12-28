import type { Permission, PlatformRole, TenantRole } from '@dsignos/contracts';
import { TENANT_HEADER } from '@dsignos/contracts';
import {
  applyDecorators,
  createParamDecorator,
  type ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import { ApiCookieAuth, ApiHeader } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthenticatedUser } from './sessions.service.js';

export const ACCESS_POLICY = 'dsignos:access';

export type AccessPolicy =
  | { kind: 'authenticated' }
  | { kind: 'platform'; roles: PlatformRole[] }
  | { kind: 'tenant'; permission: Permission };

const policy = (value: AccessPolicy) =>
  applyDecorators(SetMetadata(ACCESS_POLICY, value), ApiCookieAuth('dsignos_access'));

/** Any logged-in user, for things that concern only that user. */
export const RequireLogin = () => policy({ kind: 'authenticated' });

/** DSignOS staff. This gives no access to data of a tenant: that needs support mode. */
export const RequirePlatformRole = (...roles: PlatformRole[]) =>
  policy({ kind: 'platform', roles });

/** Someone whose role in the tenant named by X-Tenant-Id has this permission. */
export const RequirePermission = (permission: Permission) =>
  applyDecorators(
    policy({ kind: 'tenant', permission }),
    ApiHeader({ name: TENANT_HEADER, required: true, schema: { type: 'string', format: 'uuid' } }),
  );

/** The tenant that AccessGuard has verified. Queries on tenant data must use this tenantId. */
export interface TenantContext {
  tenantId: string;
  userId: string;
  /** Null in support mode, because staff are not members. */
  role: TenantRole | null;
  supportReason: string | null;
}

export interface RequestWithAccess extends Request {
  user?: AuthenticatedUser;
  tenant?: TenantContext;
}

export const CurrentUserParam = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser =>
    present(context.switchToHttp().getRequest<RequestWithAccess>().user),
);

export const CurrentTenant = createParamDecorator(
  (_data: unknown, context: ExecutionContext): TenantContext =>
    present(context.switchToHttp().getRequest<RequestWithAccess>().tenant),
);

function present<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('This route does not declare the access it uses');
  return value;
}
