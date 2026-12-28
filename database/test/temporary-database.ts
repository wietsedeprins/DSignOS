import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import pg from 'pg';

const run = promisify(execFile);
const databaseDirectory = new URL('..', import.meta.url).pathname;

export interface TemporaryDatabase {
  url: string;
  prisma: (...args: string[]) => Promise<string>;
  drop: () => Promise<void>;
}

/** Creates an empty database next to the development one, so tests never touch your own data. */
export async function createTemporaryDatabase(): Promise<TemporaryDatabase> {
  const base = process.env.DATABASE_URL;
  if (!base) throw new Error('DATABASE_URL is missing. Run pnpm env:init and pnpm infra:up.');
  const name = `dsignos_test_${randomBytes(6).toString('hex')}`;
  const url = new URL(base);
  url.pathname = `/${name}`;

  const execute = async (sql: string) => {
    const client = new pg.Client({ connectionString: base });
    await client.connect();
    try {
      await client.query(sql);
    } finally {
      await client.end();
    }
  };
  await execute(`CREATE DATABASE ${name}`);
  return {
    url: url.href,
    prisma: async (...args) => {
      const { stdout } = await run('node_modules/.bin/prisma', args, {
        cwd: databaseDirectory,
        env: { ...process.env, DATABASE_URL: url.href },
      });
      return stdout;
    },
    drop: () => execute(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`),
  };
}
