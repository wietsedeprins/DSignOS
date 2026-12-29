import { randomUUID } from 'node:crypto';
import { readinessSchema } from '@dsignos/contracts';
import { configureHttp, parseEnv } from '@dsignos/server-kit';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { workerEnvSchema } from '../src/env.js';
import { WorkerModule } from '../src/worker.module.js';

// With the queue of the other test files, this worker would take their jobs.
const QUEUE_PREFIX = `test-${randomUUID()}`;
const env = parseEnv(workerEnvSchema, { ...process.env, QUEUE_PREFIX });
let app: INestApplication<App>;

async function start(overrides: Partial<typeof env> = {}): Promise<void> {
  const module = await Test.createTestingModule({
    imports: [WorkerModule.forRoot({ ...env, ...overrides })],
  }).compile();
  app = module.createNestApplication();
  configureHttp(app);
  await app.init();
}

const ready = () => request(app.getHttpServer()).get('/health/ready');

describe('worker readiness against real services', () => {
  afterEach(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  it('is ready when PostgreSQL, Redis and the media bucket answer', async () => {
    await start();
    // The Redis connection opens in the background, so allow it a moment.
    await vi.waitFor(async () => expect((await ready()).status).toBe(200), { timeout: 5_000 });
    const { checks } = readinessSchema.parse((await ready()).body);
    expect(Object.values(checks).map((check) => check.status)).toEqual(['up', 'up', 'up']);
  });

  it.each([
    ['database', { DATABASE_URL: 'postgresql://nobody:wrong@127.0.0.1:1/none' }],
    ['redis', { REDIS_URL: 'redis://127.0.0.1:1' }],
  ] as const)('answers 503 when %s is unreachable', async (name, overrides) => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    await start(overrides);
    const response = await ready().expect(503);
    expect(readinessSchema.parse(response.body).checks[name].status).toBe('down');
  });
});
