import { createDatabase } from '@dsignos/database';
import { DATABASE_POOL, MAIL_ENV, Mailer } from '@dsignos/server-kit';
import { type DynamicModule, Global, Module } from '@nestjs/common';
import type pg from 'pg';
import { AuditService } from './audit/audit.service.js';
import { DATABASE } from './database.js';
import { API_ENV, type ApiEnv } from './env.js';
import { AuthService } from './identity/auth.service.js';
import { MfaService } from './identity/mfa.service.js';
import { PasswordLinks } from './identity/password-links.js';
import { RateLimiter } from './identity/rate-limiter.js';
import { SessionsService } from './identity/sessions.service.js';

/** Building blocks that every feature uses: database, audit log, mail and login sessions. */
@Global()
@Module({})
export class CoreModule {
  static forRoot(env: ApiEnv): DynamicModule {
    const shared = [
      { provide: API_ENV, useValue: env },
      { provide: MAIL_ENV, useValue: env },
      {
        provide: DATABASE,
        useFactory: (pool: pg.Pool) => createDatabase(pool),
        inject: [DATABASE_POOL],
      },
      AuditService,
      Mailer,
      RateLimiter,
      PasswordLinks,
      SessionsService,
      MfaService,
      AuthService,
    ];
    return { module: CoreModule, providers: shared, exports: shared };
  }
}
