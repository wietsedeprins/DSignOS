import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HealthService } from './health.service.js';

const ok = () => Promise.resolve();
const fail = () => Promise.reject(new Error('connect ECONNREFUSED 10.0.0.5:5432'));

function createService(probes: { query?: unknown; ping?: unknown; send?: unknown }) {
  return new HealthService(
    'api',
    { S3_BUCKET: 'media' },
    { query: probes.query ?? ok } as never,
    { ping: probes.ping ?? ok } as never,
    { send: probes.send ?? ok } as never,
  );
}

describe('HealthService', () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('is ready when every dependency answers', async () => {
    expect(await createService({}).readiness()).toEqual({
      status: 'ready',
      service: 'api',
      checks: {
        database: { status: 'up', required: true },
        redis: { status: 'up', required: true },
        storage: { status: 'up', required: false },
      },
    });
  });

  it.each([
    ['database', { query: fail }],
    ['redis', { ping: fail }],
  ] as const)('is not ready when %s is down', async (name, probes) => {
    const report = await createService(probes).readiness();
    expect(report.status).toBe('not_ready');
    expect(report.checks[name].status).toBe('down');
  });

  it('stays ready but reports it when object storage is down', async () => {
    const report = await createService({ send: fail }).readiness();
    expect(report.status).toBe('ready');
    expect(report.checks.storage.status).toBe('down');
  });

  it('does not put connection details in the report', async () => {
    const report = await createService({ query: fail }).readiness();
    expect(JSON.stringify(report)).not.toContain('10.0.0.5');
  });

  it('treats a dependency that never answers as down', async () => {
    vi.useFakeTimers();
    const pending = createService({ ping: () => new Promise(() => undefined) }).readiness();
    await vi.advanceTimersByTimeAsync(3_000);
    expect((await pending).checks.redis.status).toBe('down');
  });
});
