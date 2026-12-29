import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@dsignos/database';
import { configureHttp, parseEnv, REDIS } from '@dsignos/server-kit';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Redis } from 'ioredis';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { DATABASE } from '../src/database.js';
import { workerEnvSchema } from '../src/env.js';
import { WorkerModule } from '../src/worker.module.js';

let app: INestApplication<App>;
beforeAll(async () => {
  const env = parseEnv(workerEnvSchema, { ...process.env, CLAMD_URL: '', MOLLIE_API_KEY: '' });
  const module = await Test.createTestingModule({ imports: [WorkerModule.forRoot(env)] }).compile();
  app = module.createNestApplication();
  configureHttp(app);
  await app.init();
  await vi.waitFor(() => app.get<Redis>(REDIS).ping(), { timeout: 5_000 });
});
afterAll(() => app.close());

it('tells how many players are silent and which invoices need somebody', async () => {
  const db = app.get<PrismaClient>(DATABASE);
  const tenant = async (status: string) =>
    (await db.tenant.create({ data: { name: 'Test', slug: randomUUID(), status } })).id;
  const player = async (tenantId: string, lastSeenAt: Date | null, paired = true) => {
    const { id: playerId } = await db.player.create({ data: { tenantId, name: 'P', lastSeenAt } });
    if (!paired) return;
    await db.playerCredential.create({
      data: { tenantId, playerId, credentialHash: randomUUID(), confirmedAt: new Date() },
    });
  };
  const count = async (line: string) => {
    const { text } = await request(app.getHttpServer()).get('/metrics').expect(200);
    const found = text.split('\n').find((one) => one.startsWith(`${line} `));
    return Number(found?.split(' ')[1]);
  };
  const before = {
    online: await count('dsignos_players{state="online"}'),
    offline: await count('dsignos_players{state="offline"}'),
    invoices: await count('dsignos_invoices_need_attention'),
  };

  const active = await tenant('active');
  await player(active, new Date());
  await player(active, new Date(0));
  await player(active, null, false);
  await player(await tenant('suspended'), new Date(0));
  await db.invoice.create({
    data: {
      ...{ tenantId: active, month: new Date('2026-01-01'), error: 'Mollie 422' },
      ...{ subtotalCents: 1, vatCents: 0, totalCents: 1 },
    },
  });
  expect(await count('dsignos_players{state="online"}')).toBe(before.online + 1);
  expect(await count('dsignos_players{state="offline"}')).toBe(before.offline + 1);
  expect(await count('dsignos_invoices_need_attention')).toBe(before.invoices + 1);
  expect(await count('dsignos_media_jobs{state="failed"}')).toBe(0);
});
