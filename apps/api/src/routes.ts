import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import type { ApiEnv } from './env.js';

/** Business endpoints live under /api/v1. Health and metrics stay at the root, where Caddy does not expose them. */
export function configureRoutes(app: INestApplication, env: Pick<ApiEnv, 'TRUSTED_PROXIES'>): void {
  // Decides which address counts as the client's, which the rate limits depend on.
  (app as NestExpressApplication).set('trust proxy', env.TRUSTED_PROXIES);
  app.use((_request: Request, response: Response, next: NextFunction) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.setGlobalPrefix('api/v1', { exclude: ['health', 'health/ready', 'metrics'] });
}
