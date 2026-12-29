import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@dsignos/database';
import { type Mail, Mailer, parseEnv } from '@dsignos/server-kit';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DATABASE } from '../src/database.js';
import { workerEnvSchema } from '../src/env.js';
import { OutageMonitor } from '../src/outages/outage-monitor.js';
import { WorkerModule } from '../src/worker.module.js';

const MINUTE = 60_000;
const START = new Date('2026-12-29T12:00:00Z').getTime();
/** Every test plays on its own clock, in minutes after noon. */
const at = (minute: number) => new Date(START + minute * MINUTE);

let app: INestApplication;
let db: PrismaClient;
let monitor: OutageMonitor;
let mails: Mail[] = [];
let delivers = true;

beforeAll(async () => {
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  }
  // With the queue of the other test files, this worker would take their jobs.
  const QUEUE_PREFIX = `test-${randomUUID()}`;
  const env = parseEnv(workerEnvSchema, { ...process.env, CLAMD_URL: '', QUEUE_PREFIX });
  const module = await Test.createTestingModule({ imports: [WorkerModule.forRoot(env)] }).compile();
  app = module.createNestApplication();
  await app.init();
  db = app.get<PrismaClient>(DATABASE);
  monitor = app.get(OutageMonitor);
  vi.spyOn(app.get(Mailer), 'deliver').mockImplementation((mail) => {
    if (delivers) mails.push(mail);
    return Promise.resolve(delivers);
  });
});
afterAll(() => app.close());
beforeEach(() => {
  mails = [];
  delivers = true;
});

async function customer(options: { outageMail?: boolean } = {}) {
  const { id: tenantId } = await db.tenant.create({ data: { name: 'Test', slug: randomUUID() } });
  const user = await db.user.create({
    data: { email: `${randomUUID()}@example.test`, displayName: 'Test' },
  });
  await db.tenantMembership.create({
    data: { tenantId, userId: user.id, role: 'owner', outageMail: options.outageMail ?? true },
  });
  const inbox = () => mails.filter(({ to }) => to === user.email).map(({ subject }) => subject);
  const text = () => mails.findLast(({ to }) => to === user.email)?.text;
  return { tenantId, inbox, text };
}

async function screen(tenantId: string, name = 'Toog') {
  const { id } = await db.player.create({
    data: { tenantId, name, pairedAt: at(-60), lastSeenAt: at(0), onlineSince: at(-60) },
  });
  await db.playerCredential.create({
    data: { tenantId, playerId: id, credentialHash: randomUUID(), confirmedAt: at(-60) },
  });
  const outages = () =>
    db.playerOutage.findMany({ where: { playerId: id }, orderBy: { startedAt: 'asc' } });
  /** What a heartbeat leaves behind. */
  const seen = (minute: number, since = minute) =>
    db.player.update({ where: { id }, data: { lastSeenAt: at(minute), onlineSince: at(since) } });
  return { id, outages, seen };
}

/** A round of the monitor in every minute from `from` to `to`, while the API is up. */
async function rounds(from: number, to: number, api = -60) {
  for (let minute = from; minute <= to; minute++) {
    const uptime = { since: at(api), seenAt: at(minute) };
    await db.serviceUptime.upsert({
      where: { service: 'api' },
      create: { service: 'api', ...uptime },
      update: uptime,
    });
    await monitor.run(at(minute));
  }
}

describe('outages', () => {
  it('start after the time that the customer chose, and are mailed once', async () => {
    const { tenantId, inbox, text } = await customer();
    const { outages } = await screen(tenantId);
    await rounds(1, 9);
    expect(await outages()).toEqual([]);
    await rounds(10, 40);
    expect(await outages()).toMatchObject([{ startedAt: at(0), endedAt: null, mailedAt: at(11) }]);
    expect(inbox()).toEqual(['Toog offline bij Test']);
    expect(text()).toContain(`/klanten/${tenantId}/players`);
    expect(text()).toContain('voor het laatst gezien 29 december om 13:00');

    const slow = await customer();
    await db.tenant.update({ where: { id: slow.tenantId }, data: { offlineAfterMinutes: 60 } });
    const patient = await screen(slow.tenantId);
    await rounds(41, 59);
    expect(await patient.outages()).toEqual([]);
    await rounds(60, 61);
    expect(slow.inbox()).toHaveLength(1);
  });

  it('end when the player stays online, not when it comes and goes', async () => {
    const { tenantId, inbox, text } = await customer();
    const { outages, seen } = await screen(tenantId);
    await rounds(10, 11);
    // Back for three minutes at a time, for an hour.
    for (let minute = 15; minute < 75; minute += 6) {
      for (let i = 0; i < 3; i++) {
        await seen(minute + i, minute);
        await rounds(minute + i, minute + i);
      }
      await rounds(minute + 3, minute + 5);
    }
    expect(await outages()).toHaveLength(1);
    expect(inbox()).toHaveLength(1);

    for (let minute = 80; minute <= 86; minute++) {
      await seen(minute, 80);
      await rounds(minute, minute);
    }
    expect(await outages()).toMatchObject([{ startedAt: at(0), endedAt: at(80) }]);
    expect(inbox()).toEqual(['Toog offline bij Test', 'Toog weer online bij Test']);
    expect(text()).toContain('offline van 29 december om 13:00 tot 29 december om 14:20');
  });

  it('come together in one mail, and at most one per quarter of an hour', async () => {
    const { tenantId, inbox } = await customer();
    await screen(tenantId, 'Raam');
    const second = await screen(tenantId, 'Toog');
    await second.seen(1); // Goes silent a moment later, as behind the same router.
    const third = await screen(tenantId, 'Terras');
    await third.seen(5);
    await rounds(10, 25);
    expect(inbox()).toEqual(['2 schermen offline bij Test']);
    await rounds(26, 40);
    expect(inbox()).toEqual(['2 schermen offline bij Test', 'Terras offline bij Test']);
  });

  it('are not mailed when they are over before that', async () => {
    const { tenantId, inbox } = await customer();
    await screen(tenantId, 'Raam');
    const second = await screen(tenantId, 'Toog');
    await second.seen(5);
    await rounds(10, 15); // The mail about the first one just went out.
    for (let minute = 16; minute <= 40; minute++) {
      await second.seen(minute, 16);
      await rounds(minute, minute);
    }
    expect(await second.outages()).toMatchObject([{ endedAt: at(16), mailedAt: null }]);
    expect(inbox()).toEqual(['Raam offline bij Test']);
  });

  it('do not start because the API itself was away', async () => {
    const { tenantId, inbox } = await customer();
    const { outages } = await screen(tenantId);
    await db.serviceUptime.upsert({
      where: { service: 'api' },
      create: { service: 'api', since: at(-60), seenAt: at(0) },
      update: { since: at(-60), seenAt: at(0) },
    });
    for (let minute = 2; minute <= 30; minute++) await monitor.run(at(minute));
    expect(await outages()).toEqual([]);
    // Back since 30: players get the same time as always to report.
    await rounds(30, 39, 30);
    expect(await outages()).toEqual([]);
    await rounds(40, 41, 30);
    expect(inbox()).toEqual(['Toog offline bij Test']);
  });

  it('do not count for players that are switched off, revoked, new or of a closed customer', async () => {
    const { tenantId, inbox } = await customer();
    const closed = await customer();
    await db.tenant.update({ where: { id: closed.tenantId }, data: { status: 'suspended' } });
    const [muted, revoked, fresh, suspended, later] = [
      await screen(tenantId),
      await screen(tenantId),
      await screen(tenantId),
      await screen(closed.tenantId),
      await screen(tenantId, 'Later'),
    ];
    await db.player.update({ where: { id: muted.id }, data: { outageAlerts: false } });
    await db.playerCredential.updateMany({
      where: { playerId: revoked.id },
      data: { revokedAt: at(1) },
    });
    await db.player.update({ where: { id: fresh.id }, data: { lastSeenAt: null } });
    await rounds(10, 12);
    for (const { outages } of [muted, revoked, fresh, suspended]) {
      expect(await outages()).toEqual([]);
    }
    expect(inbox()).toEqual(['Later offline bij Test']);
    await db.player.update({ where: { id: later.id }, data: { outageAlerts: false } });
    await rounds(13, 40);
    expect(await later.outages()).toMatchObject([{ endedAt: at(13) }]);
    expect(inbox()).toHaveLength(1);
  });

  it('are mailed later when the mail server is away, and only by one of two workers', async () => {
    const { tenantId, inbox } = await customer();
    const nobody = await customer({ outageMail: false });
    await screen(tenantId);
    await screen(nobody.tenantId);
    delivers = false;
    await rounds(10, 20);
    delivers = true;
    await rounds(21, 21);
    await Promise.all([monitor.run(at(22)), monitor.run(at(22)), monitor.run(at(22))]);
    await rounds(23, 40);
    expect(inbox()).toEqual(['Toog offline bij Test']);
    expect(nobody.inbox()).toEqual([]);
  });

  it('are kept for 90 days, and measurements for 30', async () => {
    const { tenantId } = await customer();
    const { id, outages } = await screen(tenantId);
    const day = 24 * 60;
    await db.playerOutage.createMany({
      data: [89, 91].map((days) => ({
        ...{ tenantId, playerId: id, startedAt: at(-days * day - 5), endedAt: at(-days * day) },
      })),
    });
    await db.playerMeasurement.createMany({
      data: [29, 31].map((days) => ({
        ...{ tenantId, playerId: id, at: at(-days * day), diskFreeBytes: 1 },
      })),
    });
    // The clean-up runs once an hour, and the tests before this one share the monitor.
    await monitor.run(at(61 * 10));
    expect(await outages()).toMatchObject([{ endedAt: at(-89 * day) }]);
    expect(await db.playerMeasurement.count({ where: { playerId: id } })).toBe(1);
  });
});
