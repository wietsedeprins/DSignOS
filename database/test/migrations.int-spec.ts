import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTemporaryDatabase, type TemporaryDatabase } from './temporary-database.js';

let database: TemporaryDatabase;
let pool: pg.Pool;

describe('migrations on an empty database', () => {
  beforeAll(async () => {
    database = await createTemporaryDatabase();
    await database.prisma('migrate', 'deploy');
    pool = new pg.Pool({ connectionString: database.url });
  });
  afterAll(async () => {
    await pool.end();
    await database.drop();
  });

  it('give exactly the tables that schema.prisma describes', async () => {
    // Exits with an error when there is a difference.
    await database.prisma(
      'migrate',
      'diff',
      '--from-config-datasource',
      '--to-schema',
      'schema.prisma',
      '--exit-code',
    );
  });

  it('can run again without changing anything', async () => {
    expect(await database.prisma('migrate', 'deploy')).toContain('No pending migrations');
  });

  it('put tenant_id on every table with data of a tenant', async () => {
    const { rows } = await pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables t
       WHERE table_schema = 'public' AND NOT EXISTS (
         SELECT 1 FROM information_schema.columns c
         WHERE c.table_schema = 'public' AND c.table_name = t.table_name
           AND c.column_name = 'tenant_id')
       ORDER BY table_name`,
    );
    // A new table without tenant_id must be added here on purpose.
    expect(rows.map((row) => row.table_name)).toEqual([
      '_prisma_migrations',
      'password_reset_tokens',
      'refresh_tokens',
      'sessions',
      'tenants',
      'users',
    ]);
  });

  it('refuse unknown roles and statuses', async () => {
    await expect(
      pool.query(
        `INSERT INTO users (email, display_name, platform_role) VALUES ('a@b.c', 'A', 'god')`,
      ),
    ).rejects.toThrow('users_platform_role_check');
    await expect(
      pool.query(`INSERT INTO tenants (name, slug, status) VALUES ('A', 'a', 'gone')`),
    ).rejects.toThrow('tenants_status_check');
  });

  it('treat email addresses as equal whatever their case', async () => {
    await pool.query(`INSERT INTO users (email, display_name) VALUES ('case@example.test', 'A')`);
    await expect(
      pool.query(`INSERT INTO users (email, display_name) VALUES ('CASE@example.test', 'B')`),
    ).rejects.toThrow('users_email_key');
  });

  it('keep the audit log append-only', async () => {
    await pool.query(`INSERT INTO audit_logs (action, resource_type) VALUES ('test', 'test')`);
    for (const sql of [
      `UPDATE audit_logs SET action = 'x'`,
      'DELETE FROM audit_logs',
      'TRUNCATE audit_logs',
    ]) {
      await expect(pool.query(sql)).rejects.toThrow('append-only');
    }
  });
});
