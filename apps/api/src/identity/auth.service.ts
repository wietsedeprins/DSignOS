import {
  type CurrentUser,
  type LoginRequest,
  type PasswordResetConfirm,
  ROLE_PERMISSIONS,
  type TenantRole,
} from '@dsignos/contracts';
import { hashPassword, type PrismaClient, verifyPassword } from '@dsignos/database';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database.js';
import { MfaRequiredException, MfaService } from './mfa.service.js';
import { PasswordLinks } from './password-links.js';
import { type Limit, RateLimiter } from './rate-limiter.js';
import { type AuthenticatedUser, type IssuedTokens, SessionsService } from './sessions.service.js';
import { hashToken, HOUR, MINUTE } from './tokens.js';

// The strict login limit is per account and address together: per account alone, anyone could
// lock somebody else out with a few wrong passwords.
const LOGIN_PER_IP: Limit = { name: 'login-ip', max: 50, windowMs: 15 * MINUTE };
const LOGIN_PER_ACCOUNT: Limit = { name: 'login-account', max: 100, windowMs: 15 * MINUTE };
const LOGIN_PER_PAIR: Limit = { name: 'login-pair', max: 10, windowMs: 15 * MINUTE };
const RESET_PER_IP: Limit = { name: 'reset-ip', max: 20, windowMs: HOUR };
const RESET_PER_ACCOUNT: Limit = { name: 'reset-account', max: 3, windowMs: HOUR };
const CONFIRM_PER_IP: Limit = { name: 'confirm-ip', max: 20, windowMs: HOUR };
const REFRESH_PER_IP: Limit = { name: 'refresh-ip', max: 300, windowMs: 15 * MINUTE };

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly sessions: SessionsService,
    private readonly links: PasswordLinks,
    private readonly mfa: MfaService,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
  ) {}

  async login({ email, password, code }: LoginRequest, ip: string): Promise<IssuedTokens> {
    const pair = `${email} ${ip}`;
    await this.limiter.consume(LOGIN_PER_IP, ip);
    await this.limiter.consume(LOGIN_PER_PAIR, pair);
    await this.limiter.consume(LOGIN_PER_ACCOUNT, email);

    const user = await this.db.user.findUnique({ where: { email } });
    const valid = await verifyPassword(user?.passwordHash ?? null, password);
    if (!user || !valid) {
      if (user) {
        await this.audit.record(
          this.db,
          { userId: user.id, tenantId: null },
          { action: 'auth.login_failed', resourceType: 'user', resourceId: user.id },
        );
      }
      throw new UnauthorizedException('Email address or password is incorrect.');
    }

    if (user.mfaEnabledAt) {
      // The limits above also count this answer, so it helps nobody to guess passwords faster.
      if (code === undefined) throw new MfaRequiredException();
      if (!(await this.mfa.verify(user.id, code))) {
        throw new UnauthorizedException('The code is incorrect.');
      }
    }

    await this.limiter.reset(LOGIN_PER_PAIR, pair);
    return this.db.$transaction(async (tx) => {
      const tokens = await this.sessions.start(tx, user.id, user.mfaEnabledAt !== null);
      await this.audit.record(
        tx,
        { userId: user.id, tenantId: null },
        { action: 'auth.login', resourceType: 'user', resourceId: user.id },
      );
      return tokens;
    });
  }

  async refresh(refreshToken: string | undefined, ip: string): Promise<IssuedTokens> {
    await this.limiter.consume(REFRESH_PER_IP, ip);
    if (!refreshToken) throw new UnauthorizedException('Log in again.');
    return this.sessions.refresh(refreshToken);
  }

  async logout(refreshToken: string | undefined): Promise<void> {
    const session = refreshToken ? await this.sessions.findByRefreshToken(refreshToken) : null;
    if (!session) return;
    await this.db.$transaction(async (tx) => {
      await this.sessions.revoke(tx, session.id);
      await this.audit.record(
        tx,
        { userId: session.userId, tenantId: null },
        { action: 'auth.logout', resourceType: 'session', resourceId: session.id },
      );
    });
  }

  /** Answers the same, and equally fast, whether or not the account exists. */
  async requestPasswordReset(email: string, ip: string): Promise<void> {
    await this.limiter.consume(RESET_PER_IP, ip);
    await this.limiter.consume(RESET_PER_ACCOUNT, email);
    this.sendResetLink(email).catch((error: unknown) => {
      this.logger.error('Creating a password link failed', error);
    });
  }

  async confirmPasswordReset({ token, password }: PasswordResetConfirm, ip: string): Promise<void> {
    await this.limiter.consume(CONFIRM_PER_IP, ip);
    const passwordHash = await hashPassword(password);
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      const [used] = await tx.passwordResetToken.updateManyAndReturn({
        where: { tokenHash: hashToken(token), consumedAt: null, expiresAt: { gt: now } },
        data: { consumedAt: now },
        select: { userId: true },
      });
      if (!used) throw new BadRequestException('This link is no longer valid. Request a new one.');
      const { userId } = used;
      await tx.user.update({ where: { id: userId }, data: { passwordHash } });
      await tx.passwordResetToken.deleteMany({ where: { userId } });
      // Whoever knew the old password must not stay logged in.
      await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
      await this.audit.record(
        tx,
        { userId, tenantId: null },
        { action: 'auth.password_set', resourceType: 'user', resourceId: userId },
      );
    });
  }

  async describe(user: AuthenticatedUser): Promise<CurrentUser> {
    const memberships = await this.db.tenantMembership.findMany({
      where: { userId: user.id },
      select: { role: true, tenant: { select: { id: true, name: true, slug: true } } },
      orderBy: { tenant: { name: 'asc' } },
    });
    const { id, email, displayName, platformRole } = user;
    return {
      user: { id, email, displayName, platformRole },
      mfa: {
        enabled: user.mfaEnabled,
        verified: user.mfaVerified,
        required: platformRole !== 'user',
      },
      tenants: memberships.map(({ tenant, role }) => ({
        ...tenant,
        role: role as TenantRole,
        permissions: [...ROLE_PERMISSIONS[role as TenantRole]],
      })),
    };
  }

  private async sendResetLink(email: string): Promise<void> {
    const user = await this.db.user.findUnique({ where: { email } });
    if (!user) return;
    const link = await this.db.$transaction(async (tx) => {
      await this.audit.record(
        tx,
        { userId: user.id, tenantId: null },
        { action: 'auth.password_reset_requested', resourceType: 'user', resourceId: user.id },
      );
      return this.links.createReset(tx, user.id);
    });
    this.links.sendReset(user.email, link);
  }
}
