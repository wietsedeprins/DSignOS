import { describe, expect, it } from 'vitest';
import { infrastructureEnvSchema, parseEnv } from './env.js';

const valid = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/dsignos',
  REDIS_URL: 'redis://:pass@localhost:6379',
  S3_ENDPOINT: 'http://localhost:9000',
  S3_REGION: 'eu-west-1',
  S3_BUCKET: 'media',
  S3_ACCESS_KEY: 'key',
  S3_SECRET_KEY: 'secret',
};

describe('parseEnv', () => {
  it('fills in defaults', () => {
    expect(parseEnv(infrastructureEnvSchema, valid)).toMatchObject({
      NODE_ENV: 'development',
      LOG_LEVEL: 'info',
    });
  });

  it('names every wrong variable without repeating its value', () => {
    const broken = { ...valid, DATABASE_URL: 'mysql://root:hunter2@localhost', S3_BUCKET: '' };
    const run = () => parseEnv(infrastructureEnvSchema, broken);
    expect(run).toThrow(/DATABASE_URL, S3_BUCKET/);
    expect(run).not.toThrow(/hunter2/);
  });
});
