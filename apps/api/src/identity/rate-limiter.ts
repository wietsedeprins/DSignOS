import { REDIS } from '@dsignos/server-kit';
import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { Redis } from 'ioredis';
import { hashToken } from './tokens.js';

export interface Limit {
  name: string;
  max: number;
  windowMs: number;
}

// One script, so a key can never be left behind without an expiry.
const COUNT = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
return count`;

/** Counts attempts per fixed time window in Redis, shared by all API processes. */
@Injectable()
export class RateLimiter {
  private readonly logger = new Logger(RateLimiter.name);

  constructor(@Inject(REDIS) private readonly redis: Redis) {}

  async consume(limit: Limit, subject: string): Promise<void> {
    const count = await this.run(() =>
      this.redis.eval(COUNT, 1, keyOf(limit, subject), limit.windowMs),
    );
    if (Number(count) > limit.max) {
      throw new HttpException('Too many attempts. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  async reset(limit: Limit, subject: string): Promise<void> {
    await this.run(() => this.redis.del(keyOf(limit, subject)));
  }

  /** Without Redis nothing is counted, so refuse instead of allowing unlimited attempts. */
  private async run<T>(command: () => Promise<T>): Promise<T> {
    try {
      return await command();
    } catch (error) {
      this.logger.error(`Redis failed: ${error instanceof Error ? error.message : 'unknown'}`);
      throw new ServiceUnavailableException();
    }
  }
}

/** Subjects are email and IP addresses, so only their hash goes to Redis. */
function keyOf(limit: Limit, subject: string): string {
  return `rate:${limit.name}:${hashToken(subject)}`;
}
