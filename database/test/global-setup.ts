import { randomBytes } from 'node:crypto';
import { createTemporaryDatabase } from './temporary-database.js';

/** Gives a whole test run its own database and job queue. The test processes inherit both. */
export default async function setup(): Promise<() => Promise<void>> {
  const database = await createTemporaryDatabase();
  try {
    await database.prisma('migrate', 'deploy');
  } catch (error) {
    await database.drop();
    throw error;
  }
  process.env.DATABASE_URL = database.url;
  // Otherwise the worker of `pnpm dev` would take the jobs of a test.
  process.env.QUEUE_PREFIX = `test-${randomBytes(6).toString('hex')}`;
  return database.drop;
}
