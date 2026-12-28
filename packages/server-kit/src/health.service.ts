import { HeadBucketCommand, type S3Client } from '@aws-sdk/client-s3';
import type { DependencyCheck, Readiness } from '@dsignos/contracts';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { InfrastructureEnv } from './env.js';
import {
  DATABASE_POOL,
  INFRASTRUCTURE_ENV,
  OBJECT_STORAGE,
  REDIS,
} from './infrastructure.module.js';

export const SERVICE_NAME = Symbol('SERVICE_NAME');

const PROBE_TIMEOUT_MS = 3_000;

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    @Inject(SERVICE_NAME) readonly serviceName: string,
    @Inject(INFRASTRUCTURE_ENV) private readonly env: Pick<InfrastructureEnv, 'S3_BUCKET'>,
    @Inject(DATABASE_POOL) private readonly pool: Pick<pg.Pool, 'query'>,
    @Inject(REDIS) private readonly redis: Pick<Redis, 'ping'>,
    @Inject(OBJECT_STORAGE) private readonly storage: Pick<S3Client, 'send'>,
  ) {}

  async readiness(): Promise<Readiness> {
    const [database, redis, storage] = await Promise.all([
      this.check('database', true, () => this.pool.query('SELECT 1')),
      this.check('redis', true, () => this.redis.ping()),
      // Only media needs object storage, so an outage there must not take the service offline.
      this.check('storage', false, () =>
        this.storage.send(new HeadBucketCommand({ Bucket: this.env.S3_BUCKET })),
      ),
    ]);
    const checks = { database, redis, storage };
    const ready = Object.values(checks).every((check) => check.status === 'up' || !check.required);
    return { status: ready ? 'ready' : 'not_ready', service: this.serviceName, checks };
  }

  private async check(
    name: string,
    required: boolean,
    probe: () => Promise<unknown>,
  ): Promise<DependencyCheck> {
    try {
      await withTimeout(probe(), PROBE_TIMEOUT_MS);
      return { status: 'up', required };
    } catch (error) {
      // The endpoint is unauthenticated, so the reason goes to the log and not to the response.
      this.logger.warn(`Check "${name}" failed: ${describeError(error)}`);
      return { status: 'down', required };
    }
  }
}

function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  // Node reports a refused connection on several addresses as an error with an empty message.
  return error.message || ('code' in error ? String(error.code) : error.name);
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`No answer within ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
