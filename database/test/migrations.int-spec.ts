import { readFile } from 'node:fs/promises';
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
      'pairing_requests',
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

describe('migrations on a database of sprint 1', () => {
  it('keep the existing data', async () => {
    const previous = '20261228220000_identity_and_tenants';
    const old = await createTemporaryDatabase();
    const client = new pg.Client({ connectionString: old.url });
    await client.connect();
    try {
      const file = new URL(`../migrations/${previous}/migration.sql`, import.meta.url);
      await client.query(await readFile(file, 'utf8'));
      await old.prisma('migrate', 'resolve', '--applied', previous);
      await client.query(`INSERT INTO tenants (name, slug) VALUES ('Oud', 'oud')`);
      await client.query(`INSERT INTO locations (tenant_id, name) SELECT id, 'Gent' FROM tenants`);
      await client.query(`INSERT INTO audit_logs (action, resource_type) VALUES ('old', 'test')`);

      await old.prisma('migrate', 'deploy');
      const { rows } = await client.query(
        `SELECT l.name, a.action, a.actor_player_id FROM locations l, audit_logs a`,
      );
      expect(rows).toEqual([{ name: 'Gent', action: 'old', actor_player_id: null }]);
      // Deleting a tenant also takes players that stand in one of its locations.
      await client.query(
        `INSERT INTO players (tenant_id, location_id, name) SELECT tenant_id, id, 'P' FROM locations`,
      );
      await client.query('DELETE FROM tenants');
      expect((await client.query('SELECT 1 FROM players')).rowCount).toBe(0);
    } finally {
      await client.end();
      await old.drop();
    }
  });
});
