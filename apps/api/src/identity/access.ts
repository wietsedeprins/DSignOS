import type { Feature, Permission, PlatformRole, TenantRole } from '@dsignos/contracts';
import { TENANT_HEADER } from '@dsignos/contracts';
import {
  applyDecorators,
  createParamDecorator,
  type ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import { ApiBearerAuth, ApiCookieAuth, ApiHeader } from '@nestjs/swagger';
import type { Request } from 'express';
import type { AuthenticatedUser } from './sessions.service.js';

export const ACCESS_POLICY = 'dsignos:access';

export type AccessPolicy =
  | { kind: 'authenticated' }
  | { kind: 'platform'; roles: PlatformRole[] }
  | { kind: 'tenant'; permission: Permission }
  | { kind: 'player' }
  | { kind: 'api-key' };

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

/** The player software itself, with the credential of one device. A login gives no access here. */
export const RequirePlayer = () =>
  applyDecorators(
    SetMetadata(ACCESS_POLICY, { kind: 'player' } satisfies AccessPolicy),
    ApiBearerAuth('player'),
  );

/** Other software of a customer, with a key. It enters the tenant of that key, whatever it says. */
export const RequireApiKey = () =>
  applyDecorators(
    SetMetadata(ACCESS_POLICY, { kind: 'api-key' } satisfies AccessPolicy),
    ApiBearerAuth('api-key'),
  );

export const NEEDED_FEATURE = 'dsignos:feature';

/** On top of the access: only when the subscription of the customer includes this. */
export const RequireFeature = (feature: Feature) => SetMetadata(NEEDED_FEATURE, feature);

/** The tenant that AccessGuard has verified. Queries on tenant data must use this tenantId. */
export interface TenantContext {
  tenantId: string;
  userId: string;
  /** Null in support mode, because staff are not members. */
  role: TenantRole | null;
  /** For the few cases where a route needs more than it declares, depending on the data. */
  permissions: readonly Permission[];
  supportReason: string | null;
  /** Set when a key of this user is used, and not the dashboard. */
  apiKeyId?: string;
}

/** The player that AccessGuard has verified, with the tenant that it belongs to. */
export interface PlayerContext {
  tenantId: string;
  playerId: string;
  credentialId: string;
}

export interface RequestWithAccess extends Request {
  user?: AuthenticatedUser;
  tenant?: TenantContext;
  player?: PlayerContext;
}

export const CurrentUserParam = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedUser =>
    present(context.switchToHttp().getRequest<RequestWithAccess>().user),
);

export const CurrentTenant = createParamDecorator(
  (_data: unknown, context: ExecutionContext): TenantContext =>
    present(context.switchToHttp().getRequest<RequestWithAccess>().tenant),
);

export const CurrentPlayer = createParamDecorator(
  (_data: unknown, context: ExecutionContext): PlayerContext =>
    present(context.switchToHttp().getRequest<RequestWithAccess>().player),
);

function present<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('This route does not declare the access it uses');
  return value;
}
