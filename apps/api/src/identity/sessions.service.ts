import type { PlatformRole } from '@dsignos/contracts';
import type { Database, PrismaClient } from '@dsignos/database';
import { ConflictException, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database.js';
import { createToken, DAY, hashToken, inFuture, MINUTE } from './tokens.js';

const ACCESS_TTL = 15 * MINUTE;
const REFRESH_TTL = 7 * DAY;
const SESSION_TTL = 30 * DAY;
/** Two browser tabs may refresh at the same moment. Later than this, reuse means theft. */
const REUSE_GRACE = 10_000;

export interface AuthenticatedUser {
  id: string;
  email: string;
  displayName: string;
  platformRole: PlatformRole;
  sessionId: string;
  mfaEnabled: boolean;
  /** Whether this login passed the second step. */
  mfaVerified: boolean;
}

interface IssuedToken {
  token: string;
  expiresAt: Date;
}

export interface IssuedTokens {
  access: IssuedToken;
  refresh: IssuedToken;
}

@Injectable()
export class SessionsService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  async start(db: Database, userId: string, mfaVerified: boolean): Promise<IssuedTokens> {
    // Sessions that ended have no further use, and keeping them would keep personal data.
    await db.session.deleteMany({ where: { userId, expiresAt: { lt: new Date() } } });
    const access = createToken();
    const refresh = createToken();
    const accessExpiresAt = inFuture(ACCESS_TTL);
    const refreshExpiresAt = inFuture(REFRESH_TTL);
    await db.session.create({
      data: {
        userId,
        mfaVerified,
        accessTokenHash: access.hash,
        accessExpiresAt,
        expiresAt: inFuture(SESSION_TTL),
        refreshTokens: { create: { tokenHash: refresh.hash, expiresAt: refreshExpiresAt } },
      },
    });
    return {
      access: { token: access.token, expiresAt: accessExpiresAt },
      refresh: { token: refresh.token, expiresAt: refreshExpiresAt },
    };
  }

  async authenticate(accessToken: string): Promise<AuthenticatedUser | null> {
    const now = new Date();
    const session = await this.db.session.findFirst({
      where: {
        accessTokenHash: hashToken(accessToken),
        accessExpiresAt: { gt: now },
        expiresAt: { gt: now },
        revokedAt: null,
      },
      select: {
        id: true,
        mfaVerified: true,
        user: {
          select: {
            ...{ id: true, email: true, displayName: true, platformRole: true },
            mfaEnabledAt: true,
          },
        },
      },
    });
    if (!session) return null;
    const { mfaEnabledAt, ...user } = session.user;
    return {
      ...user,
      platformRole: user.platformRole as PlatformRole,
      sessionId: session.id,
      mfaEnabled: mfaEnabledAt !== null,
      mfaVerified: session.mfaVerified && mfaEnabledAt !== null,
    };
  }

  /** Exchanges a refresh token for new tokens. Each refresh token works once. */
  async refresh(refreshToken: string): Promise<IssuedTokens> {
    const tokenHash = hashToken(refreshToken);
    const now = new Date();
    const issued = await this.db.$transaction(async (tx) => {
      // One conditional update, so two simultaneous requests cannot both use the token.
      const [used] = await tx.refreshToken.updateManyAndReturn({
        where: {
          tokenHash,
          consumedAt: null,
          expiresAt: { gt: now },
          session: { revokedAt: null, expiresAt: { gt: now } },
        },
        data: { consumedAt: now },
        select: { session: { select: { id: true, expiresAt: true } } },
      });
      if (!used) return null;

      const access = createToken();
      const refresh = createToken();
      const accessExpiresAt = inFuture(ACCESS_TTL);
      const refreshExpiresAt = earliest(inFuture(REFRESH_TTL), used.session.expiresAt);
      const { count } = await tx.session.updateMany({
        where: { id: used.session.id, revokedAt: null },
        data: { accessTokenHash: access.hash, accessExpiresAt },
      });
      if (count === 0) return null;
      await tx.refreshToken.create({
        data: { sessionId: used.session.id, tokenHash: refresh.hash, expiresAt: refreshExpiresAt },
      });
      return {
        access: { token: access.token, expiresAt: accessExpiresAt },
        refresh: { token: refresh.token, expiresAt: refreshExpiresAt },
      };
    });
    if (issued) return issued;
    await this.handleReuse(tokenHash, now);
    throw new UnauthorizedException('Log in again.');
  }

  async revoke(db: Database, sessionId: string): Promise<void> {
    await db.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  /** Finds the session of a refresh token, so logging out also works with an expired access token. */
  async findByRefreshToken(refreshToken: string): Promise<{ id: string; userId: string } | null> {
    const token = await this.db.refreshToken.findUnique({
      where: { tokenHash: hashToken(refreshToken) },
      select: { session: { select: { id: true, userId: true } } },
    });
    return token?.session ?? null;
  }

  private async handleReuse(tokenHash: string, now: Date): Promise<void> {
    const token = await this.db.refreshToken.findUnique({
      where: { tokenHash },
      include: { session: true },
    });
    if (!token?.consumedAt || token.session.revokedAt) return;
    if (now.getTime() - token.consumedAt.getTime() < REUSE_GRACE) {
      throw new ConflictException('This session was refreshed a moment ago. Repeat the request.');
    }
    // Either the user or a thief holds an old token, and there is no telling who.
    await this.db.$transaction(async (tx) => {
      await this.revoke(tx, token.sessionId);
      await this.audit.record(
        tx,
        { userId: token.session.userId, tenantId: null },
        {
          action: 'auth.refresh_token_reused',
          resourceType: 'session',
          resourceId: token.sessionId,
        },
      );
    });
  }
}

function earliest(a: Date, b: Date): Date {
  return a < b ? a : b;
}
