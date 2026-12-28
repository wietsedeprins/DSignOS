import { S3Client } from '@aws-sdk/client-s3';
import {
  type DynamicModule,
  Global,
  Inject,
  Logger,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Redis } from 'ioredis';
import pg from 'pg';
import type { InfrastructureEnv } from './env.js';

export const INFRASTRUCTURE_ENV = Symbol('INFRASTRUCTURE_ENV');
export const DATABASE_POOL = Symbol('DATABASE_POOL');
export const REDIS = Symbol('REDIS');
export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');

const CONNECT_TIMEOUT_MS = 2_000;

function createDatabasePool(env: InfrastructureEnv): pg.Pool {
  const logger = new Logger('Database');
  const pool = new pg.Pool({
    connectionString: env.DATABASE_URL,
    connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
  });
  // Without a listener, a dropped idle connection would crash the process.
  pool.on('error', (error) => logger.error(`Idle connection lost: ${error.message}`));
  return pool;
}

function createRedis(env: InfrastructureEnv): Redis {
  const logger = new Logger('Redis');
  const redis = new Redis(env.REDIS_URL, {
    connectTimeout: CONNECT_TIMEOUT_MS,
    // Fail at once while disconnected instead of piling up commands; ioredis keeps reconnecting.
    enableOfflineQueue: false,
  });
  let connected = true;
  redis.on('ready', () => {
    connected = true;
    logger.log('Connected');
  });
  // ioredis reports every failed attempt; log only the change to disconnected.
  redis.on('error', (error: Error) => {
    if (connected) logger.error(`Connection failed: ${error.message}`);
    connected = false;
  });
  return redis;
}

function createObjectStorage(env: InfrastructureEnv): S3Client {
  return new S3Client({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    forcePathStyle: true,
    credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
    maxAttempts: 1,
  });
}

/** Opens the connections to PostgreSQL, Redis and object storage, and closes them on shutdown. */
@Global()
@Module({})
export class InfrastructureModule implements OnApplicationShutdown {
  constructor(
    @Inject(DATABASE_POOL) private readonly pool: pg.Pool,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(OBJECT_STORAGE) private readonly storage: S3Client,
  ) {}

  static forRoot(env: InfrastructureEnv): DynamicModule {
    return {
      module: InfrastructureModule,
      providers: [
        { provide: INFRASTRUCTURE_ENV, useValue: env },
        { provide: DATABASE_POOL, useFactory: () => createDatabasePool(env) },
        { provide: REDIS, useFactory: () => createRedis(env) },
        { provide: OBJECT_STORAGE, useFactory: () => createObjectStorage(env) },
      ],
      exports: [INFRASTRUCTURE_ENV, DATABASE_POOL, REDIS, OBJECT_STORAGE],
    };
  }

  async onApplicationShutdown(): Promise<void> {
    this.redis.disconnect();
    this.storage.destroy();
    await this.pool.end();
  }
}
