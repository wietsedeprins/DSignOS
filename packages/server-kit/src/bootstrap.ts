import { ConsoleLogger, type INestApplication, type LogLevel, type Type } from '@nestjs/common';
import { type DynamicModule } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import type { InfrastructureEnv } from './env.js';
import { ErrorEnvelopeFilter } from './error-envelope.filter.js';
import { logRequests, measureRequests } from './metrics.js';
import { requestId } from './request-id.js';

const NEST_LEVEL = {
  error: 'error',
  warn: 'warn',
  info: 'log',
  debug: 'debug',
} as const satisfies Record<InfrastructureEnv['LOG_LEVEL'], LogLevel>;

/** These services answer with data and never with a page, so a browser may do nothing with it. */
function securityHeaders(_request: Request, response: Response, next: NextFunction): void {
  response.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
}

/** Request handling that every DSignOS HTTP service shares. */
export function configureHttp(app: INestApplication): void {
  (app as NestExpressApplication).disable('x-powered-by');
  app.use(requestId);
  app.use(securityHeaders);
  app.use(measureRequests);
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
  app.use(logRequests);
  configureHttp(app);
  app.enableShutdownHooks();
  return app;
}
