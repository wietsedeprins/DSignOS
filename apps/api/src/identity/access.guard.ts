import {
  type Feature,
  type Permission,
  ROLE_PERMISSIONS,
  SUPPORT_PERMISSIONS,
  TENANT_HEADER,
  type TenantRole,
} from '@dsignos/contracts';
import type { PrismaClient } from '@dsignos/database';
import { PUBLIC_ROUTE } from '@dsignos/server-kit';
import {
  BadRequestException,
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { z } from 'zod';
import { ApiKeyAccessService } from '../api-keys/api-key-access.service.js';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database.js';
import { API_ENV, type ApiEnv } from '../env.js';
import { requireFeatures } from '../plan/features.js';
import { PlayerCredentials } from '../players/player-credentials.js';
import { OPEN_TENANT_STATUSES } from '../tenants/tenant-status.js';
import {
  ACCESS_POLICY,
  type AccessPolicy,
  NEEDED_FEATURE,
  type RequestWithAccess,
  type TenantContext,
} from './access.js';
import { readSessionCookies } from './cookies.js';
import { type AuthenticatedUser, SessionsService } from './sessions.service.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Decides for every request whether it may go on. Routes that declare nothing are refused. */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(API_ENV) private readonly env: ApiEnv,
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly sessions: SessionsService,
    private readonly audit: AuditService,
    private readonly players: PlayerCredentials,
    private readonly apiKeys: ApiKeyAccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithAccess>();
    const targets = [context.getHandler(), context.getClass()];
    const cookies = readSessionCookies(request, this.env);
    this.refuseForgery(request, cookies.access !== undefined || cookies.refresh !== undefined);

    if (this.reflector.getAllAndOverride<boolean | undefined>(PUBLIC_ROUTE, targets)) return true;
    const policy = this.reflector.getAllAndOverride<AccessPolicy | undefined>(
      ACCESS_POLICY,
      targets,
    );
    if (!policy) throw new ForbiddenException();

    if (policy.kind === 'player') {
      const credential = bearerOf(request);
      const player = credential ? await this.players.authenticate(credential) : null;
      if (!player) throw new UnauthorizedException('This player is not paired.');
      request.player = player;
      return true;
    }
    if (policy.kind === 'api-key') {
      const key = bearerOf(request);
      const tenant = key ? await this.apiKeys.authenticate(key) : null;
      if (!tenant) {
        // What the standard for HTTP asks, and how an assistant learns that a key is needed.
        request.res?.setHeader('WWW-Authenticate', 'Bearer');
        throw new UnauthorizedException('This key does not exist, or not any more.');
      }
      request.tenant = tenant;
      await this.requireFeature(tenant, targets);
      return true;
    }

    const user = cookies.access ? await this.sessions.authenticate(cookies.access) : null;
    if (!user) throw new UnauthorizedException('Log in to continue.');
    request.user = user;

    if (policy.kind === 'platform') {
      if (!policy.roles.includes(user.platformRole)) {
        throw new ForbiddenException('You do not have access to this.');
      }
      requireSecondStep(user);
    }
    if (policy.kind === 'tenant') {
      request.tenant = await this.enterTenant(request, user, policy.permission);
      await this.requireFeature(request.tenant, targets);
    }
    return true;
  }

  private async requireFeature(
    { tenantId }: TenantContext,
    targets: Parameters<Reflector['getAllAndOverride']>[1],
  ): Promise<void> {
    const feature = this.reflector.getAllAndOverride<Feature | undefined>(NEEDED_FEATURE, targets);
    if (feature) await requireFeatures(this.db, tenantId, [feature]);
  }

  /**
   * Stops other websites from using a visitor's login (CSRF). Browsers send Origin with every
   * request that changes something, so a missing one next to a session cookie is refused too.
   */
  private refuseForgery(request: RequestWithAccess, hasCookies: boolean): void {
    if (SAFE_METHODS.has(request.method)) return;
    const { origin } = request.headers;
    if (origin === this.env.WEB_ORIGIN || (origin === undefined && !hasCookies)) return;
    throw new ForbiddenException('This request does not come from the dashboard.');
  }

  private async enterTenant(
    request: RequestWithAccess,
    user: AuthenticatedUser,
    permission: Permission,
  ): Promise<TenantContext> {
    const header = z.uuid().safeParse(request.header(TENANT_HEADER));
    if (!header.success) {
      throw new BadRequestException(`The ${TENANT_HEADER} header must hold the id of a tenant.`);
    }
    const tenantId = header.data;

    const membership = await this.db.tenantMembership.findUnique({
      where: { tenantId_userId: { tenantId, userId: user.id } },
      select: { role: true, tenant: { select: { status: true } } },
    });
    if (membership) {
      const role = membership.role as TenantRole;
      if (!OPEN_TENANT_STATUSES.includes(membership.tenant.status)) {
        throw new ForbiddenException('This organisation is not active.');
      }
      const permissions = ROLE_PERMISSIONS[role];
      requirePermission(permissions, permission);
      return { tenantId, userId: user.id, role, permissions, supportReason: null };
    }

    const support = await this.db.supportSession.findFirst({
      where: {
        sessionId: user.sessionId,
        userId: user.id,
        tenantId,
        endedAt: null,
        expiresAt: { gt: new Date() },
      },
    });
    // The same answer for a tenant that does not exist, so ids cannot be probed.
    if (!support) throw new ForbiddenException('You do not have access to this organisation.');
    requireSecondStep(user);
    // The role is read again here: support mode ends when someone stops being staff.
    const permissions = SUPPORT_PERMISSIONS[user.platformRole];
    requirePermission(permissions, permission);
    const supportReason = support.reason;
    const tenant = { tenantId, userId: user.id, role: null, permissions, supportReason };
    // The customer can see everything staff looked at, not only what they changed.
    await this.audit.record(this.db, tenant, {
      action: 'support.request',
      resourceType: 'support_session',
      resourceId: support.id,
      metadata: { method: request.method, path: request.path },
    });
    return tenant;
  }
}

const bearerOf = ({ headers }: RequestWithAccess): string | undefined =>
  /^Bearer (\S+)$/i.exec(headers.authorization ?? '')?.[1];

/** A password alone never opens the platform or the data of a customer to staff. */
function requireSecondStep(user: AuthenticatedUser): void {
  if (!user.mfaVerified)
    throw new ForbiddenException('Set up the second step of your login first.');
}

function requirePermission(granted: readonly Permission[], needed: Permission): void {
  if (!granted.includes(needed)) {
    throw new ForbiddenException('Your role does not allow this.');
  }
}
