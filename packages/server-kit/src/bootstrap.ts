import { ConsoleLogger, type INestApplication, type LogLevel, type Type } from '@nestjs/common';
import { type DynamicModule } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { InfrastructureEnv } from './env.js';
import { ErrorEnvelopeFilter } from './error-envelope.filter.js';
import { requestId } from './request-id.js';

const NEST_LEVEL = {
  error: 'error',
  warn: 'warn',
  info: 'log',
  debug: 'debug',
} as const satisfies Record<InfrastructureEnv['LOG_LEVEL'], LogLevel>;

/** Request handling that every DSignOS HTTP service shares. */
export function configureHttp(app: INestApplication): void {
  (app as NestExpressApplication).disable('x-powered-by');
  app.use(requestId);
  app.useGlobalFilters(new ErrorEnvelopeFilter());
}

/** Creates a service with JSON logs in production and connections that close on SIGTERM. */
export async function createService(
  module: Type | DynamicModule,
  env: Pick<InfrastructureEnv, 'NODE_ENV' | 'LOG_LEVEL'>,
): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(module, {
    logger: new ConsoleLogger({
      json: env.NODE_ENV === 'production',
      logLevels: [NEST_LEVEL[env.LOG_LEVEL]],
    }),
  });
  configureHttp(app);
  app.enableShutdownHooks();
  return app;
}
