import { randomBytes } from 'node:crypto';
import { MFA_REQUIRED, type MfaRecovery, type MfaSetup } from '@dsignos/contracts';
import { type Database, type PrismaClient, verifyPassword } from '@dsignos/database';
import { CodedException } from '@dsignos/server-kit';
import {
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service.js';
import { DATABASE } from '../database.js';
import { API_ENV, type ApiEnv } from '../env.js';
import { type Limit, RateLimiter } from './rate-limiter.js';
import type { AuthenticatedUser } from './sessions.service.js';
import { hashToken, MINUTE } from './tokens.js';
import { createTotpSecret, matchTotp, openSecret, sealSecret, toBase32, totpUri } from './totp.js';

/** Per account, from every address together: a code is only six digits. */
const CODES_PER_ACCOUNT: Limit = { name: 'mfa-account', max: 10, windowMs: 15 * MINUTE };
const PASSWORDS_PER_ACCOUNT: Limit = { name: 'mfa-password', max: 10, windowMs: 15 * MINUTE };

const RECOVERY_CODES = 10;

/** The second step of a login: a code from an authenticator app, or one of the recovery codes. */
@Injectable()
export class MfaService {
  constructor(
    @Inject(DATABASE) private readonly db: PrismaClient,
    @Inject(API_ENV) private readonly env: ApiEnv,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditService,
  ) {}

  /** A new secret. It does nothing until `enable` proves that the app has it. */
  async setUp(user: AuthenticatedUser, password: string): Promise<MfaSetup> {
    await this.limiter.consume(PASSWORDS_PER_ACCOUNT, user.id);
    const row = await this.db.user.findUniqueOrThrow({ where: { id: user.id } });
    // Somebody at an unlocked computer must not be able to lock the owner out.
    if (!(await verifyPassword(row.passwordHash, password))) {
      throw new ForbiddenException('The password is incorrect.');
    }
    const secret = createTotpSecret();
    const { count } = await this.db.user.updateMany({
      where: { id: user.id, mfaEnabledAt: null },
      data: { mfaSecret: sealSecret(secret, this.env.MFA_SECRET_KEY, user.id), mfaLastStep: null },
    });
    if (count === 0) throw alreadyOn();
    return { secret: toBase32(secret), uri: totpUri(secret, user.email) };
  }

  async enable(user: AuthenticatedUser, code: string): Promise<MfaRecovery> {
    await this.limiter.consume(CODES_PER_ACCOUNT, user.id);
    return this.db.$transaction(async (tx) => {
      const row = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
      if (row.mfaEnabledAt) throw alreadyOn();
      const step = row.mfaSecret && matchTotp(this.open(row.mfaSecret, user.id), code);
      if (!step) throw wrongCode();
      const { count } = await tx.user.updateMany({
        where: { id: user.id, mfaEnabledAt: null, mfaSecret: row.mfaSecret },
        data: { mfaEnabledAt: new Date(), mfaLastStep: step },
      });
      if (count === 0) throw alreadyOn();
      // Logins from before this moment knew only the password.
      await tx.session.updateMany({
        where: { userId: user.id, id: { not: user.sessionId }, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.session.update({ where: { id: user.sessionId }, data: { mfaVerified: true } });
      const recoveryCodes = await this.replaceRecoveryCodes(tx, user.id);
      await this.record(tx, user.id, 'auth.mfa_enabled');
      return { recoveryCodes };
    });
  }

  /** Staff have no choice, so they can only change phones with a recovery code or a reset. */
  async disable(user: AuthenticatedUser, code: string): Promise<void> {
    if (user.platformRole !== 'user') {
      throw new ForbiddenException('Staff cannot switch off the second step.');
    }
    if (!(await this.verify(user.id, code))) throw wrongCode();
    await this.db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { mfaSecret: null, mfaEnabledAt: null, mfaLastStep: null },
      });
      await tx.mfaRecoveryCode.deleteMany({ where: { userId: user.id } });
      await this.record(tx, user.id, 'auth.mfa_disabled');
    });
  }

  /** New recovery codes. The old ones stop working. */
  async renewRecoveryCodes(user: AuthenticatedUser, code: string): Promise<MfaRecovery> {
    if (!(await this.verify(user.id, code))) throw wrongCode();
    return this.db.$transaction(async (tx) => {
      const recoveryCodes = await this.replaceRecoveryCodes(tx, user.id);
      await this.record(tx, user.id, 'auth.mfa_recovery_renewed');
      return { recoveryCodes };
    });
  }

  /** Whether this code is right. Every code works once, also when two requests race. */
  async verify(userId: string, code: string): Promise<boolean> {
    await this.limiter.consume(CODES_PER_ACCOUNT, userId);
    const row = await this.db.user.findUniqueOrThrow({ where: { id: userId } });
    if (row.mfaEnabledAt && row.mfaSecret && (await this.use(userId, row.mfaSecret, code))) {
      await this.limiter.reset(CODES_PER_ACCOUNT, userId);
      return true;
    }
    await this.record(this.db, userId, 'auth.mfa_failed');
    return false;
  }

  private async use(userId: string, sealed: string, code: string): Promise<boolean> {
    const step = matchTotp(this.open(sealed, userId), code);
    if (step !== null) {
      const { count } = await this.db.user.updateMany({
        where: { id: userId, OR: [{ mfaLastStep: null }, { mfaLastStep: { lt: step } }] },
        data: { mfaLastStep: step },
      });
      return count === 1;
    }
    const { count } = await this.db.mfaRecoveryCode.updateMany({
      where: { userId, codeHash: hashRecovery(code), usedAt: null },
      data: { usedAt: new Date() },
    });
    if (count === 0) return false;
    await this.record(this.db, userId, 'auth.mfa_recovery_used');
    return true;
  }

  private async replaceRecoveryCodes(db: Database, userId: string): Promise<string[]> {
    // 50 random bits each, which nobody can guess at ten attempts per quarter of an hour.
    const codes = Array.from({ length: RECOVERY_CODES }, () => {
      const text = toBase32(randomBytes(7)).slice(0, 10).toLowerCase();
      return `${text.slice(0, 5)}-${text.slice(5)}`;
    });
    await db.mfaRecoveryCode.deleteMany({ where: { userId } });
    await db.mfaRecoveryCode.createMany({
      data: codes.map((code) => ({ userId, codeHash: hashRecovery(code) })),
    });
    return codes;
  }

  private open(sealed: string, userId: string): Buffer {
    return openSecret(sealed, this.env.MFA_SECRET_KEY, userId);
  }

  private record(
    db: Database,
    userId: string,
    action:
      | 'auth.mfa_enabled'
      | 'auth.mfa_disabled'
      | 'auth.mfa_failed'
      | 'auth.mfa_recovery_used'
      | 'auth.mfa_recovery_renewed',
  ): Promise<void> {
    const actor = { userId, tenantId: null };
    return this.audit.record(db, actor, { action, resourceType: 'user', resourceId: userId });
  }
}

/** The password was right. Its own code, because the login page must ask for the second step now. */
export class MfaRequiredException extends CodedException {
  constructor() {
    super(MFA_REQUIRED, 'Enter the code of your authenticator app.', HttpStatus.UNAUTHORIZED);
  }
}

/** Not 401: the login itself is fine. */
const wrongCode = () => new ForbiddenException('The code is incorrect.');
const alreadyOn = () => new ConflictException('The second step is already on.');

const hashRecovery = (code: string): string =>
  hashToken(code.toLowerCase().replace(/[^a-z2-7]/g, ''));
