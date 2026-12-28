import { createTemporaryDatabase } from '../../../../database/test/temporary-database.js';

/** Gives the whole test run its own database. The test processes inherit DATABASE_URL. */
export default async function setup(): Promise<() => Promise<void>> {
  const database = await createTemporaryDatabase();
  try {
    await database.prisma('migrate', 'deploy');
  } catch (error) {
    await database.drop();
    throw error;
  }
  process.env.DATABASE_URL = database.url;
  return database.drop;
}
