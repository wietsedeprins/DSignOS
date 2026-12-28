import type { Readiness } from '@dsignos/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getPlatformStatus } from './platform-status';

const report: Readiness = {
  status: 'not_ready',
  service: 'api',
  checks: {
    database: { status: 'down', required: true },
    redis: { status: 'up', required: true },
    storage: { status: 'up', required: false },
  },
};

describe('getPlatformStatus', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('returns the report that comes with a 503', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(report, { status: 503 })));
    expect(await getPlatformStatus('http://api')).toEqual(report);
  });

  it('returns null when the API is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    expect(await getPlatformStatus('http://api')).toBeNull();
  });

  it('returns null when the answer is not a readiness report', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ status: 'ready' })));
    expect(await getPlatformStatus('http://api')).toBeNull();
  });
});
