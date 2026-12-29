import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@dsignos/database';
import { parseEnv } from '@dsignos/server-kit';
import { Test, type TestingModule } from '@nestjs/testing';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { DATABASE } from '../src/database.js';
import { workerEnvSchema } from '../src/env.js';
import { PlaybackRetention } from '../src/playback/playback-retention.js';
import { WorkerModule } from '../src/worker.module.js';

const DAY = 24 * 60 * 60_000;
const NOW = new Date('2026-12-29T12:00:00Z');

let module: TestingModule;
let db: PrismaClient;
beforeAll(async () => {
  const env = parseEnv(workerEnvSchema, { ...process.env, CLAMD_URL: '' });
  module = await Test.createTestingModule({ imports: [WorkerModule.forRoot(env)] }).compile();
  db = module.get<PrismaClient>(DATABASE);
});
afterAll(() => module.close());

it('keeps the proof for advertisers much longer than the rest of the playback log', async () => {
  const { id: tenantId } = await db.tenant.create({ data: { name: 'Test', slug: randomUUID() } });
  const event = (days: number, isAd: boolean) => {
    const at = new Date(NOW.getTime() - days * DAY);
    const ids = { bookingId: randomUUID(), campaignId: randomUUID(), creativeId: randomUUID() };
    return {
      ...{ tenantId, playerId: randomUUID(), eventId: randomUUID(), batchId: randomUUID() },
      ...{ manifestVersion: days, contentType: 'playlist', contentId: randomUUID() },
      ...{ mediaId: randomUUID(), startedAt: at, endedAt: at, result: 'completed' },
      ...(isAd && ids),
    };
  };
  const ages = [1, 89, 91, 729, 731];
  await db.playbackEvent.createMany({
    data: ages.flatMap((days) => [event(days, true), event(days, false)]),
  });
  await module.get(PlaybackRetention).run(NOW);
  const left = await db.playbackEvent.findMany({ where: { tenantId } });
  const daysOf = (isAd: boolean) =>
    left
      .filter(({ campaignId }) => (campaignId !== null) === isAd)
      .map((row) => row.manifestVersion)
      .toSorted((a, b) => a - b);
  expect(daysOf(true)).toEqual([1, 89, 91, 729]);
  expect(daysOf(false)).toEqual([1, 89]);
});
