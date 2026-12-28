import { describe, expect, it } from 'vitest';
import { errorEnvelopeSchema, readinessSchema } from './index.js';

const up = { status: 'up', required: true };

describe('readinessSchema', () => {
  it('accepts a complete report', () => {
    const report = {
      status: 'ready',
      service: 'api',
      checks: { database: up, redis: up, storage: { status: 'down', required: false } },
    };
    expect(readinessSchema.parse(report)).toEqual(report);
  });

  it('rejects a report that leaves out a dependency', () => {
    const report = { status: 'ready', service: 'api', checks: { database: up, redis: up } };
    expect(readinessSchema.safeParse(report).success).toBe(false);
  });
});

describe('errorEnvelopeSchema', () => {
  it('requires a request id', () => {
    expect(
      errorEnvelopeSchema.safeParse({ error: { code: 'NOT_FOUND', message: 'x' } }).success,
    ).toBe(false);
  });
});
