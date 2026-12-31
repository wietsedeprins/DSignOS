import { PUBLIC_ROUTE } from '@dsignos/server-kit';
import { MetadataScanner, ModulesContainer, NestFactory, Reflector } from '@nestjs/core';
import { expect, it } from 'vitest';
import { AppModule } from './app.module.js';
import type { ApiEnv } from './env.js';
import { ACCESS_POLICY } from './identity/access.js';

it('has an access policy on every route, and only these are public', async () => {
  const app = await NestFactory.create(AppModule.forRoot({} as ApiEnv), {
    preview: true,
    logger: ['error'],
  });
  const controllers = [...app.get(ModulesContainer).values()].flatMap((module) => [
    ...module.controllers.values(),
  ]);
  const scanner = new MetadataScanner();
  const reflector = new Reflector();
  const open: string[] = [];
  const undeclared: string[] = [];
  let routes = 0;
  for (const { metatype } of controllers) {
    if (typeof metatype !== 'function') continue;
    const prototype = metatype.prototype as Record<string, () => unknown>;
    for (const name of scanner.getAllMethodNames(prototype)) {
      const handler = prototype[name];
      if (!handler || !Reflect.hasMetadata('path', handler)) continue;
      routes++;
      const targets = [handler, metatype];
      const route = `${metatype.name}.${name}`;
      if (reflector.getAllAndOverride(PUBLIC_ROUTE, targets)) open.push(route);
      else if (!reflector.getAllAndOverride(ACCESS_POLICY, targets)) undeclared.push(route);
    }
  }
  expect(routes).toBeGreaterThan(20);
  expect(undeclared).toEqual([]);
  expect(open.sort()).toEqual([
    'AuthController.confirmPasswordReset',
    'AuthController.login',
    'AuthController.logout',
    'AuthController.refresh',
    'AuthController.requestPasswordReset',
    'DevicesController.offerPairing',
    'HealthController.live',
    'HealthController.ready',
    'MetricsController.metrics',
    'WebsiteEventsController.count',
  ]);
});
