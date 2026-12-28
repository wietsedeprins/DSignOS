import type { INestApplication } from '@nestjs/common';

/** Business endpoints live under /api/v1. Health stays at the root, where Caddy does not expose it. */
export function configureRoutes(app: INestApplication): void {
  app.setGlobalPrefix('api/v1', { exclude: ['health', 'health/ready'] });
}
