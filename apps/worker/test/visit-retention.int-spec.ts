import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@dsignos/database';
import { parseEnv } from '@dsignos/server-kit';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { DATABASE } from '../src/database.js';
import { workerEnvSchema } from '../src/env.js';
import { VisitRetention } from '../src/website/visit-retention.js';
import { WorkerModule } from '../src/worker.module.js';

const NOW = new Date('2028-06-01T12:00:00Z');
const ago = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60_000);

let module: TestingModule;
let db: PrismaClient;
beforeAll(async () => {
  const env = parseEnv(workerEnvSchema, { ...process.env, CLAMD_URL: '' });
  module = await Test.createTestingModule({ imports: [WorkerModule.forRoot(env)] }).compile();
  db = module.get<PrismaClient>(DATABASE);
});
afterAll(() => module.close());

it('removes visits after thirteen months, and a visitor with the last one', async () => {
  const add = async (ages: number[]) => {
    const { id } = await db.websiteVisitor.create({
      data: { id: randomUUID(), firstSeenAt: ago(Math.max(0, ...ages)) },
    });
    for (const days of ages) {
      await db.websiteVisit.create({
        data: {
          ...{ id: randomUUID(), visitorId: id, startedAt: ago(days), source: '', campaign: '' },
          ...{ country: 'BE', device: 'phone', browser: 'Safari', system: 'iOS', language: 'nl' },
          steps: { create: { at: ago(days), kind: 'page', value: '/' } },
        },
      });
    }
    return id;
  };
  const gone = await add([500, 396]);
  const back = await add([396, 394]);
  const starting = await add([]);
  await module.get(VisitRetention).run(NOW);
  const left = await db.websiteVisitor.findMany({
    where: { id: { in: [gone, back, starting] } },
    include: { visits: { include: { steps: true } } },
  });
  expect(new Map(left.map(({ id, visits }) => [id, visits.length]))).toEqual(
    new Map([
      [back, 1],
      [starting, 0],
    ]),
  );
});
