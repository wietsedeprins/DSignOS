import { Controller, Get, type INestApplication, Logger, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { configureHttp } from './bootstrap.js';
import { logRequests, MetricsController } from './metrics.js';

@Controller('things')
class ThingsController {
  @Get(':id')
  thing(): never {
    throw new NotFoundException();
  }
}

let app: INestApplication<App>;
const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
beforeAll(async () => {
  const module = await Test.createTestingModule({
    controllers: [ThingsController, MetricsController],
  }).compile();
  app = module.createNestApplication({ logger: false });
  app.use(logRequests);
  configureHttp(app);
  await app.init();
});
afterAll(() => app.close());

describe('requests', () => {
  it('are counted and logged by route, without ids, query or address', async () => {
    const answer = await request(app.getHttpServer()).get('/things/secret-id?token=secret-token');
    await request(app.getHttpServer()).get('/nowhere/secret-id');
    const { text } = await request(app.getHttpServer()).get('/metrics').expect(200);
    expect(text).toMatch(/_count\{method="GET",route="\/things\/:id",status="404"\} 1/);
    expect(text).toMatch(/_count\{method="GET",route="unmatched",status="404"\} 1/);

    const lines = log.mock.calls
      .map(([line]) => line as unknown)
      .filter((l) => typeof l === 'object');
    expect(lines).toMatchObject([
      { method: 'GET', route: '/things/:id', status: 404 },
      { route: 'unmatched' },
    ]);
    expect(lines[0]).toMatchObject({ requestId: answer.headers['x-request-id'] });
    // Words that cannot occur in the random id of a request.
    expect(JSON.stringify(lines) + text).not.toMatch(/secret-id|secret-token/);
  });
});
