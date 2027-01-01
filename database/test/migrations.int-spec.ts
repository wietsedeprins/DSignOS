import { readdir, readFile } from 'node:fs/promises';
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
      'billing_settings',
      'mfa_recovery_codes',
      'pairing_requests',
      'password_reset_tokens',
      'plans',
      'refresh_tokens',
      'service_uptime',
      'sessions',
      'tenants',
      'users',
      'website_counts',
      'website_steps',
      'website_visitors',
      'website_visits',
    ]);
  });

  it('keep one invoice per month, and leave the lines of a sent one alone', async () => {
    await pool.query(`INSERT INTO tenants (name, slug) VALUES ('Invoiced', 'invoiced')`);
    const add = (status: string) =>
      pool.query<{ id: string }>(
        `INSERT INTO invoices (tenant_id, month, status, subtotal_cents, vat_cents, total_cents)
         SELECT id, '2027-01-01', $1, 100, 21, 121 FROM tenants WHERE slug = 'invoiced'
         RETURNING id`,
        [status],
      );
    const { rows } = await add('draft');
    await expect(add('draft')).rejects.toThrow('invoices_one_per_month');
    const invoice = [rows[0]?.id];
    const line = (price: number) =>
      pool.query(
        `INSERT INTO invoice_lines
           (tenant_id, invoice_id, position, kind, description, quantity, unit_price_cents, vat_rate)
         SELECT tenant_id, id, $2, 'rental', 'Scherm', 1, $2, 21 FROM invoices WHERE id = $1`,
        [...invoice, price],
      );
    await line(100);
    await pool.query(
      `UPDATE invoices SET status = 'open', provider = 'mollie', provider_id = 'x',
         sending_at = now(), recipient = '{}' WHERE id = $1`,
      invoice,
    );
    await expect(line(200)).rejects.toThrow();
    const change = `UPDATE invoice_lines SET quantity = 2 WHERE invoice_id = $1`;
    await expect(pool.query(change, invoice)).rejects.toThrow();
    await pool.query(`UPDATE invoices SET status = 'cancelled' WHERE id = $1`, invoice);
    await add('draft');
  });

  it('keep one permission to collect per customer, and never a whole account number', async () => {
    await pool.query(`INSERT INTO tenants (name, slug) VALUES ('Collected', 'collected')`);
    const add = (hint: string | null, provider = 'mollie') =>
      pool.query(
        `INSERT INTO payment_mandates
           (tenant_id, provider, customer_id, payment_id, account_hint, terms_version)
         SELECT id, $2, 'c', 'p', $1, 1 FROM tenants WHERE slug = 'collected'`,
        [hint, provider],
      );
    await expect(add('BE68539007547034')).rejects.toThrow('payment_mandates_account_hint_check');
    await add('7034');
    await add('7034', 'mollie-test');
    await expect(add(null)).rejects.toThrow('payment_mandates_one_running');
    await expect(pool.query(`UPDATE payment_mandates SET status = 'active'`)).rejects.toThrow(
      'payment_mandates_status_check',
    );
    await pool.query(`UPDATE payment_mandates SET status = 'ended', ended_at = now()`);
    await add(null);
    const settings = await pool.query('SELECT auto_send, reminders FROM billing_settings');
    expect(settings.rows).toEqual([{ auto_send: false, reminders: false }]);
    await expect(pool.query('INSERT INTO billing_settings (id) VALUES (2)')).rejects.toThrow(
      'billing_settings_values_check',
    );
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

describe('published versions', () => {
  beforeAll(async () => {
    database = await createTemporaryDatabase();
    await database.prisma('migrate', 'deploy');
    pool = new pg.Pool({ connectionString: database.url });
    await pool.query(`INSERT INTO tenants (name, slug) VALUES ('A', 'a')`);
  });
  afterAll(async () => {
    await pool.end();
    await database.drop();
  });

  it.each(['playlist', 'layout'])('of a %s cannot be changed or deleted', async (kind) => {
    const extra = kind === 'layout' ? { column: ', width, height', value: ', 1080, 1920' } : null;
    await pool.query(
      `INSERT INTO ${kind}s (tenant_id, name${extra?.column ?? ''})
       SELECT id, 'P'${extra?.value ?? ''} FROM tenants`,
    );
    await pool.query(
      `INSERT INTO ${kind}_versions (tenant_id, ${kind}_id, version, snapshot)
       SELECT tenant_id, id, 1, '{"items":[]}' FROM ${kind}s`,
    );
    await pool.query(`UPDATE ${kind}s SET published_id = (SELECT id FROM ${kind}_versions)`);
    for (const sql of [
      `UPDATE ${kind}_versions SET snapshot = '{}'`,
      `UPDATE ${kind}_versions SET version = 2`,
      `DELETE FROM ${kind}_versions`,
      `TRUNCATE ${kind}_versions CASCADE`,
    ]) {
      await expect(pool.query(sql)).rejects.toThrow(`${kind}_versions is immutable`);
    }
  });

  it('go away with their tenant, also when they are planned', async () => {
    await pool.query(
      `INSERT INTO schedules (tenant_id, name, playlist_id, timezone, starts_at)
       SELECT tenant_id, 'S', id, 'Europe/Brussels', now() FROM playlists`,
    );
    await pool.query(
      `INSERT INTO default_contents (tenant_id, layout_id) SELECT tenant_id, id FROM layouts`,
    );
    // One fallback per tenant, although the columns for a screen and a group are empty.
    await expect(
      pool.query(
        `INSERT INTO default_contents (tenant_id, playlist_id) SELECT tenant_id, id FROM playlists`,
      ),
    ).rejects.toThrow('duplicate key');
    await pool.query('DELETE FROM tenants');
    for (const table of ['playlist_versions', 'layout_versions', 'schedules']) {
      expect((await pool.query(`SELECT 1 FROM ${table}`)).rowCount).toBe(0);
    }
  });
});

describe('advertisements', () => {
  beforeAll(async () => {
    database = await createTemporaryDatabase();
    await database.prisma('migrate', 'deploy');
    pool = new pg.Pool({ connectionString: database.url });
  });
  afterAll(async () => {
    await pool.end();
    await database.drop();
  });

  it('go away with their tenant, although some of them refer to each other', async () => {
    await pool.query(`
      INSERT INTO tenants (name, slug) VALUES ('A', 'a');
      INSERT INTO players (tenant_id, name) SELECT id, 'P' FROM tenants;
      INSERT INTO media_assets (id, tenant_id, name, mime_type, size_bytes)
        SELECT gen_random_uuid(), id, 'M', 'image/png', 1 FROM tenants;
      INSERT INTO ad_placements (tenant_id, name, orientation, duration_ms)
        SELECT id, 'R', 'landscape', 10000 FROM tenants;
      INSERT INTO playlists (tenant_id, name) SELECT id, 'L' FROM tenants;
      INSERT INTO playlist_items (tenant_id, playlist_id, position, placement_id)
        SELECT p.tenant_id, p.id, 0, r.id FROM playlists p, ad_placements r;
      INSERT INTO playlist_items (tenant_id, playlist_id, position, media_id)
        SELECT p.tenant_id, p.id, 1, m.id FROM playlists p, media_assets m;
      INSERT INTO layouts (tenant_id, name, width, height) SELECT id, 'I', 1080, 1920 FROM tenants;
      INSERT INTO layout_zones (tenant_id, layout_id, position, name, x, y, width, height, fit,
          media_id)
        SELECT l.tenant_id, l.id, 0, 'Z', 0, 0, 100, 100, 'cover', m.id
        FROM layouts l, media_assets m;
      INSERT INTO advertisers (tenant_id, name) SELECT id, 'B' FROM tenants;
      INSERT INTO ad_campaigns (tenant_id, advertiser_id, name)
        SELECT tenant_id, id, 'C' FROM advertisers;
      INSERT INTO ad_creatives (tenant_id, campaign_id, media_id)
        SELECT c.tenant_id, c.id, m.id FROM ad_campaigns c, media_assets m;
      INSERT INTO ad_bookings (tenant_id, campaign_id, placement_id, timezone, first_date,
          last_date, weekdays, start_time, end_time)
        SELECT c.tenant_id, c.id, r.id, 'Europe/Brussels', '2027-01-01', '2027-01-31', '{1}',
          '00:00', '00:00' FROM ad_campaigns c, ad_placements r;
      INSERT INTO ad_booking_targets (tenant_id, booking_id, player_id)
        SELECT b.tenant_id, b.id, p.id FROM ad_bookings b, players p;
      INSERT INTO ad_booking_screens (tenant_id, booking_id, player_id)
        SELECT b.tenant_id, b.id, p.id FROM ad_bookings b, players p`);
    await expect(
      pool.query(`UPDATE playlist_items SET media_id = (SELECT id FROM media_assets)`),
    ).rejects.toThrow('playlist_items_content_check');
    await pool.query('DELETE FROM tenants');
    for (const table of ['ad_bookings', 'ad_booking_screens', 'advertisers', 'ad_placements']) {
      expect((await pool.query(`SELECT 1 FROM ${table}`)).rowCount).toBe(0);
    }
  });
});

describe('products', () => {
  it('go away with their tenant, and take their place in a promotion along', async () => {
    database = await createTemporaryDatabase();
    await database.prisma('migrate', 'deploy');
    pool = new pg.Pool({ connectionString: database.url });
    try {
      await pool.query(`
        INSERT INTO tenants (name, slug) VALUES ('A', 'a');
        INSERT INTO product_categories (tenant_id, name, name_key, position)
          SELECT id, 'K', 'k', 1 FROM tenants;
        INSERT INTO products (tenant_id, category_id, name, name_key, prices, position)
          SELECT tenant_id, id, 'P', 'p', '[]', 1 FROM product_categories;
        INSERT INTO promotions (tenant_id, name, discount, weekdays, start_time, end_time)
          SELECT id, 'H', '{"type":"none"}', '{1}', '17:00', '19:00' FROM tenants;
        INSERT INTO promotion_targets (tenant_id, promotion_id, product_id)
          SELECT p.tenant_id, p.id, d.id FROM promotions p, products d;
        INSERT INTO promotion_targets (tenant_id, promotion_id, category_id)
          SELECT p.tenant_id, p.id, c.id FROM promotions p, product_categories c`);
      await expect(pool.query(`UPDATE products SET allergens = '{milk}'`)).rejects.toThrow(
        'products_allergens_check',
      );
      await expect(pool.query('DELETE FROM product_categories')).rejects.toThrow('products');
      await pool.query('DELETE FROM products');
      expect((await pool.query('SELECT 1 FROM promotion_targets')).rowCount).toBe(1);
      await pool.query(`
        INSERT INTO products (tenant_id, category_id, name, name_key, prices, position)
          SELECT tenant_id, id, 'P', 'p', '[]', 1 FROM product_categories`);
      await pool.query('DELETE FROM tenants');
      expect((await pool.query('SELECT 1 FROM products')).rowCount).toBe(0);
    } finally {
      await pool.end();
      await database.drop();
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

describe('the migration to apps', () => {
  it('turns the fixed clock of a layout into one app per customer', async () => {
    const old = await createTemporaryDatabase();
    const client = new pg.Client({ connectionString: old.url });
    await client.connect();
    try {
      const directory = new URL('../migrations/', import.meta.url);
      const names = (await readdir(directory)).filter((name) => /^\d/.test(name)).sort();
      const run = async (name: string) =>
        client.query(await readFile(new URL(`${name}/migration.sql`, directory), 'utf8'));
      const last = names.findIndex((name) => name.endsWith('_apps'));
      for (const name of names.slice(0, last)) await run(name);
      await client.query(`
        INSERT INTO tenants (name, slug) VALUES ('A', 'a'), ('B', 'b'), ('C', 'c');
        INSERT INTO layouts (tenant_id, name, orientation) SELECT id, name, 'portrait' FROM tenants;
        INSERT INTO layout_zones (tenant_id, layout_id, position, name, x, y, width, height, fit, app)
          SELECT tenant_id, id, n, 'Z', 0, 0, 100, 100, 'cover',
            CASE WHEN n < 2 AND name <> 'C' THEN 'clock' END
          FROM layouts, generate_series(0, 2) n`);
      for (const name of names.slice(last)) await run(name);
      const { rows } = await client.query(
        `SELECT t.name, count(DISTINCT z.app_id)::int AS apps, count(z.app_id)::int AS zones,
           min(a.settings ->> 'face') AS face
         FROM tenants t JOIN layout_zones z ON z.tenant_id = t.id
         LEFT JOIN apps a ON a.id = z.app_id AND a.tenant_id = t.id
         GROUP BY t.name ORDER BY t.name`,
      );
      expect(rows).toEqual([
        { name: 'A', apps: 1, zones: 2, face: 'digital' },
        { name: 'B', apps: 1, zones: 2, face: 'digital' },
        { name: 'C', apps: 0, zones: 0, face: null },
      ]);
      await client.query('DELETE FROM tenants');
      expect((await client.query('SELECT 1 FROM apps')).rowCount).toBe(0);
    } finally {
      await client.end();
      await old.drop();
    }
  });
});

describe('the migration to smarter playback', () => {
  it('keeps what was planned and published, and refuses what cannot be', async () => {
    const old = await createTemporaryDatabase();
    const client = new pg.Client({ connectionString: old.url });
    await client.connect();
    try {
      const directory = new URL('../migrations/', import.meta.url);
      const names = (await readdir(directory)).filter((name) => /^\d/.test(name)).sort();
      const run = async (name: string) =>
        client.query(await readFile(new URL(`${name}/migration.sql`, directory), 'utf8'));
      const last = names.findIndex((name) => name.endsWith('_smarter_playback'));
      for (const name of names.slice(0, last)) await run(name);
      await client.query(`
        INSERT INTO tenants (name, slug) VALUES ('A', 'a');
        INSERT INTO media_assets (id, tenant_id, name, mime_type, size_bytes)
          SELECT gen_random_uuid(), id, 'M', 'image/png', 1 FROM tenants;
        INSERT INTO playlists (tenant_id, name) SELECT id, 'L' FROM tenants;
        INSERT INTO playlist_items (tenant_id, playlist_id, position, media_id)
          SELECT p.tenant_id, p.id, 0, m.id FROM playlists p, media_assets m;
        INSERT INTO playlist_versions (tenant_id, playlist_id, version, snapshot, media_ids)
          SELECT p.tenant_id, p.id, 1, '{"items":[]}', ARRAY[m.id] FROM playlists p, media_assets m;
        INSERT INTO schedules (tenant_id, name, playlist_id, timezone, starts_at, ends_at, weekdays)
          SELECT tenant_id, name, id, 'Europe/Brussels', now(), now() + '1 hour', days
          FROM playlists, (VALUES ('{}'::int[]), ('{1,5}'::int[])) AS d (days)`);
      for (const name of names.slice(last)) await run(name);

      const { rows } = await client.query(
        `SELECT i.when_text, i.screen_tags, v.playlist_ids, p.transition, p.shuffle
         FROM (SELECT *, shown_when::text AS when_text FROM playlist_items) i
         JOIN playlists p ON p.id = i.playlist_id JOIN playlist_versions v ON v.playlist_id = p.id`,
      );
      expect(rows).toEqual([
        { when_text: null, screen_tags: [], playlist_ids: [], transition: 'none', shuffle: false },
      ]);
      const change = async (sql: string, problem: string) =>
        expect(client.query(sql)).rejects.toThrow(problem);
      await change(`UPDATE playlist_items SET tag = 'x'`, 'playlist_items_content_check');
      await change(
        `UPDATE playlist_items SET media_id = NULL, child_playlist_id = playlist_id`,
        'playlist_items_not_itself_check',
      );
      await change(`UPDATE schedules SET repeat_rule = 'yearly'`, 'schedules_one_repeat_check');
      await change(`UPDATE schedules SET level = 'takeover'`, 'schedules_takeover_check');
      await client.query(`UPDATE schedules SET level = 'takeover' WHERE weekdays = '{}'`);

      await client.query(`
        INSERT INTO playlists (tenant_id, name)
          SELECT id, unnest(ARRAY['Outer', 'Inner']) FROM tenants;
        INSERT INTO layouts (tenant_id, name, width, height) SELECT id, 'I', 1080, 1920 FROM tenants;
        INSERT INTO playlist_items (tenant_id, playlist_id, position, child_playlist_id)
          SELECT o.tenant_id, o.id, 0, l.id FROM playlists o, playlists l
          WHERE o.name = 'Outer' AND l.name = 'Inner';
        INSERT INTO playlist_items (tenant_id, playlist_id, position, layout_id)
          SELECT o.tenant_id, o.id, 1, l.id FROM playlists o, layouts l WHERE o.name = 'Outer'`);
      await change(`DELETE FROM playlists WHERE name = 'Inner'`, 'child_playlist_id_fkey');
      await client.query('DELETE FROM tenants');
      expect((await client.query('SELECT 1 FROM playlist_items')).rowCount).toBe(0);
    } finally {
      await client.end();
      await old.drop();
    }
  });
});

describe('the migration to designs', () => {
  it('keeps the size of layouts, and refuses what cannot be', async () => {
    const old = await createTemporaryDatabase();
    const client = new pg.Client({ connectionString: old.url });
    await client.connect();
    try {
      const directory = new URL('../migrations/', import.meta.url);
      const names = (await readdir(directory)).filter((name) => /^\d/.test(name)).sort();
      const run = async (name: string) =>
        client.query(await readFile(new URL(`${name}/migration.sql`, directory), 'utf8'));
      const last = names.findIndex((name) => name.endsWith('_design'));
      for (const name of names.slice(0, last)) await run(name);
      await client.query(`
        INSERT INTO tenants (name, slug) VALUES ('A', 'a');
        INSERT INTO media_assets (id, tenant_id, name, mime_type, size_bytes)
          SELECT gen_random_uuid(), id, 'M', 'image/png', 1 FROM tenants;
        INSERT INTO layouts (tenant_id, name, orientation)
          SELECT id, kind, kind FROM tenants, (VALUES ('landscape'), ('portrait')) AS k (kind);
        INSERT INTO layout_zones (tenant_id, layout_id, position, name, x, y, width, height, fit,
            media_id)
          SELECT l.tenant_id, l.id, 0, 'Z', 0, 0, 100, 100, 'cover', m.id
          FROM layouts l, media_assets m`);
      for (const name of names.slice(last)) await run(name);

      const { rows } = await client.query(
        `SELECT l.name, l.width, l.height, l.is_template, z.lock
         FROM layouts l JOIN layout_zones z ON z.layout_id = l.id ORDER BY l.name`,
      );
      expect(rows).toEqual([
        { name: 'landscape', width: 1920, height: 1080, is_template: false, lock: 'none' },
        { name: 'portrait', width: 1080, height: 1920, is_template: false, lock: 'none' },
      ]);
      const change = async (sql: string, problem: string) =>
        expect(client.query(sql)).rejects.toThrow(problem);
      await change(`UPDATE layout_zones SET element = '{}'`, 'layout_zones_content_check');
      await change(`UPDATE layout_zones SET lock = 'x'`, 'layout_zones_lock_check');
      await change(`UPDATE layouts SET width = 9999`, 'layouts_size_check');
      await change(
        `UPDATE media_assets SET mime_type = 'application/pdf', status = 'ready', sha256 = 'x',
           width = 1, height = 1`,
        'media_assets_ready_type_check',
      );

      // Two folders on the same level cannot have the same name, but in another folder they can.
      const folder = `INSERT INTO media_folders (tenant_id, name) SELECT id, 'Zomer' FROM tenants`;
      await client.query(folder);
      await change(folder.replace('Zomer', 'zomer'), 'media_folders_name_key');
      await client.query(`
        INSERT INTO media_folders (tenant_id, name, parent_id)
          SELECT tenant_id, name, id FROM media_folders;
        UPDATE media_assets SET folder_id = (SELECT id FROM media_folders WHERE parent_id IS NULL);
        INSERT INTO brands (tenant_id, colors, logo_id, heading_font, body_font)
          SELECT tenant_id, '{#112233}', id, 'inter', 'inter' FROM media_assets`);
      await change('DELETE FROM media_folders', 'media_assets_tenant_id_folder_id_fkey');
      await client.query('DELETE FROM tenants');
      for (const table of ['media_folders', 'brands', 'media_assets']) {
        expect((await client.query(`SELECT 1 FROM ${table}`)).rowCount).toBe(0);
      }
    } finally {
      await client.end();
      await old.drop();
    }
  });
});

describe('the migration to live pictures and music', () => {
  it('keeps what there is, and refuses what cannot be', async () => {
    const old = await createTemporaryDatabase();
    const client = new pg.Client({ connectionString: old.url });
    await client.connect();
    try {
      const directory = new URL('../migrations/', import.meta.url);
      const names = (await readdir(directory)).filter((name) => /^\d/.test(name)).sort();
      const run = async (name: string) =>
        client.query(await readFile(new URL(`${name}/migration.sql`, directory), 'utf8'));
      const last = names.findIndex((name) => name.endsWith('_live_and_music'));
      for (const name of names.slice(0, last)) await run(name);
      await client.query(`
        INSERT INTO tenants (name, slug) VALUES ('A', 'a'), ('B', 'b');
        INSERT INTO apps (tenant_id, name, type, settings) SELECT id, 'Klok', 'clock', '{}' FROM tenants;
        INSERT INTO playlists (tenant_id, name) SELECT id, 'L' FROM tenants;
        INSERT INTO layouts (tenant_id, name, width, height) SELECT id, 'I', 1920, 1080 FROM tenants;
        INSERT INTO media_assets
            (id, tenant_id, name, mime_type, size_bytes, status, sha256, width, height)
          SELECT gen_random_uuid(), id, 'M', 'image/png', 1, 'ready', 'x', 1, 1 FROM tenants`);
      for (const name of names.slice(last)) await run(name);

      const { rows } = await client.query(
        `SELECT p.music_app_id AS playlist, l.music_app_id AS layout, a.type, m.status
         FROM playlists p JOIN layouts l USING (tenant_id) JOIN apps a USING (tenant_id)
           JOIN media_assets m USING (tenant_id)`,
      );
      const same = { playlist: null, layout: null, type: 'clock', status: 'ready' };
      expect(rows).toEqual([same, same]);
      const change = async (sql: string, problem: string) =>
        expect(client.query(sql)).rejects.toThrow(problem);
      await change(`UPDATE apps SET type = 'html'`, 'apps_type_check');
      await change(`UPDATE media_assets SET mime_type = 'audio/mpeg'`, 'ready_type_check');
      await change(`UPDATE media_assets SET mime_type = 'audio/mp4'`, 'sound_length_check');
      // Music of another customer.
      await change(
        `UPDATE playlists p SET music_app_id = a.id FROM apps a WHERE a.tenant_id <> p.tenant_id`,
        'playlists_tenant_id_music_app_id_fkey',
      );
      await client.query(`
        UPDATE apps SET type = 'radio';
        UPDATE playlists p SET music_app_id = a.id FROM apps a WHERE a.tenant_id = p.tenant_id;
        UPDATE layouts l SET music_app_id = a.id FROM apps a WHERE a.tenant_id = l.tenant_id`);
      await change('DELETE FROM apps', 'music_app_id_fkey');
      await client.query('DELETE FROM tenants');
      expect((await client.query('SELECT 1 FROM apps')).rowCount).toBe(0);
    } finally {
      await client.end();
      await old.drop();
    }
  });
});

describe('the migration to touch and screens in sync', () => {
  it('keeps what there is, and refuses what cannot be', async () => {
    const old = await createTemporaryDatabase();
    const client = new pg.Client({ connectionString: old.url });
    await client.connect();
    try {
      const directory = new URL('../migrations/', import.meta.url);
      const names = (await readdir(directory)).filter((name) => /^\d/.test(name)).sort();
      const run = async (name: string) =>
        client.query(await readFile(new URL(`${name}/migration.sql`, directory), 'utf8'));
      const last = names.findIndex((name) => name.endsWith('_touch_and_sync'));
      for (const name of names.slice(0, last)) await run(name);
      await client.query(`
        INSERT INTO tenants (name, slug) VALUES ('A', 'a'), ('B', 'b');
        INSERT INTO playlists (tenant_id, name) SELECT id, 'L' FROM tenants;
        INSERT INTO layouts (tenant_id, name, width, height) SELECT id, 'I', 1920, 1080 FROM tenants;
        INSERT INTO layout_zones (tenant_id, layout_id, position, name, x, y, width, height, fit)
          SELECT tenant_id, id, 0, 'Z', 0, 0, 100, 100, 'contain' FROM layouts;
        INSERT INTO screen_groups (tenant_id, name) SELECT id, 'G' FROM tenants;
        INSERT INTO players (tenant_id, name, screen_group_id)
          SELECT tenant_id, 'S', id FROM screen_groups;
        INSERT INTO players (tenant_id, name) SELECT id, 'T' FROM tenants`);
      for (const name of names.slice(last)) await run(name);

      const { rows } = await client.query(
        `SELECT DISTINCT z.action, l.idle_seconds AS idle, g.sync_mode AS sync, p.wall_column AS wall
         FROM layout_zones z JOIN layouts l USING (tenant_id) JOIN screen_groups g USING (tenant_id)
           JOIN players p USING (tenant_id)`,
      );
      expect(rows).toEqual([{ action: null, idle: 60, sync: 'off', wall: null }]);
      const change = async (sql: string, problem: string) =>
        expect(client.query(sql)).rejects.toThrow(problem);
      await change(`UPDATE layout_zones SET action = 'jump'`, 'layout_zones_action_check');
      await change(`UPDATE layout_zones SET action = 'show'`, 'layout_zones_action_content_check');
      await change(
        `UPDATE layout_zones z SET action_layout_id = z.layout_id`,
        'layout_zones_action_content_check',
      );
      // Content of another customer.
      await change(
        `UPDATE layout_zones z SET action = 'show', action_playlist_id = p.id
         FROM playlists p WHERE p.tenant_id <> z.tenant_id`,
        'layout_zones_tenant_id_action_playlist_id_fkey',
      );
      await change(`UPDATE screen_groups SET sync_mode = 'wall'`, 'screen_groups_wall_check');
      await change('UPDATE players SET wall_column = 0', 'players_wall_check');
      await change(
        `UPDATE players SET wall_column = 0, wall_row = 0 WHERE screen_group_id IS NULL`,
        'players_wall_check',
      );
      const trigger = `INSERT INTO triggers (tenant_id, name, input, seconds, playlist_id)
        SELECT tenant_id, 'K', '{}', 30, id FROM playlists`;
      await change(trigger.replace('30', '1'), 'triggers_seconds_check');
      await client.query(`${trigger};
        INSERT INTO trigger_targets (tenant_id, trigger_id, player_id)
          SELECT t.tenant_id, t.id, p.id FROM triggers t JOIN players p USING (tenant_id);
        UPDATE layout_zones z SET action = 'show', action_playlist_id = p.id
          FROM playlists p WHERE p.tenant_id = z.tenant_id;
        UPDATE screen_groups SET sync_mode = 'wall', wall_columns = 2, wall_rows = 1,
          wall_picture_mm = 1000, wall_gap_mm = 10;
        UPDATE players SET wall_column = 0, wall_row = 0 WHERE screen_group_id IS NOT NULL`);
      // Two screens in one place.
      await change(
        `UPDATE players p SET screen_group_id = g.id, wall_column = 0, wall_row = 0
         FROM screen_groups g WHERE g.tenant_id = p.tenant_id`,
        'players_tenant_id_screen_group_id_wall_column_wall_row_key',
      );
      await change('DELETE FROM playlists', 'fkey');
      await client.query('DELETE FROM tenants');
      expect((await client.query('SELECT 1 FROM trigger_targets')).rowCount).toBe(0);
    } finally {
      await client.end();
      await old.drop();
    }
  });
});

describe('the migration to saving and publishing', () => {
  it('keeps on the screens what is there now, and refuses what cannot be', async () => {
    const old = await createTemporaryDatabase();
    const client = new pg.Client({ connectionString: old.url });
    await client.connect();
    try {
      const directory = new URL('../migrations/', import.meta.url);
      const names = (await readdir(directory)).filter((name) => /^\d/.test(name)).sort();
      const run = async (name: string) =>
        client.query(await readFile(new URL(`${name}/migration.sql`, directory), 'utf8'));
      const last = names.findIndex((name) => name.endsWith('_save_and_publish'));
      for (const name of names.slice(0, last)) await run(name);
      await client.query(`
        INSERT INTO tenants (name, slug) VALUES ('A', 'a'), ('Leeg', 'leeg');
        INSERT INTO apps (tenant_id, name, type, settings, source)
          SELECT id, 'Weer', 'weather', '{"show":"now"}', '{"name":"Gent"}' FROM tenants WHERE slug = 'a';
        INSERT INTO app_feeds (tenant_id, app_id, data) SELECT tenant_id, id, '{"type":"weather"}' FROM apps;
        INSERT INTO product_categories (tenant_id, name, name_key, position)
          SELECT id, n, n, 3 - ascii(n) + ascii('a') FROM tenants, unnest(ARRAY['a', 'b']) n WHERE slug = 'a';
        INSERT INTO products (tenant_id, category_id, name, name_key, prices, position, sold_out,
            allergens, allergens_known)
          SELECT tenant_id, id, n, n, '[{"label":"","cents":350}]', 1, n = 'x',
            CASE WHEN n = 'x' THEN ARRAY['milk'] ELSE '{}' END, n = 'x'
          FROM product_categories, unnest(ARRAY['x', 'y']) n WHERE product_categories.name = 'a';
        INSERT INTO promotions (tenant_id, name, discount, weekdays, start_time, end_time, last_date)
          SELECT id, 'H', '{"type":"none"}', '{1}', '17:00', '19:00', '2027-01-31'
          FROM tenants WHERE slug = 'a';
        INSERT INTO promotion_targets (tenant_id, promotion_id, category_id)
          SELECT p.tenant_id, p.id, c.id FROM promotions p, product_categories c WHERE c.name = 'b'`);
      for (const name of names.slice(last)) await run(name);

      const apps = await client.query(
        `SELECT a.published_settings, a.published_source, a.published_version, a.has_changes, f.stage
         FROM apps a JOIN app_feeds f ON f.app_id = a.id`,
      );
      expect(apps.rows).toEqual([
        {
          ...{ published_settings: { show: 'now' }, published_source: { name: 'Gent' } },
          ...{ published_version: 1, has_changes: false, stage: 'published' },
        },
      ]);
      const { rows } = await client.query<{ content: { categories: { id: string }[] } }>(
        'SELECT content FROM published_catalogs',
      );
      // Nothing for a customer without products.
      expect(rows).toHaveLength(1);
      const product = { description: '', prices: [{ label: '', cents: 350 }], photo: null };
      expect(rows[0]?.content).toMatchObject({
        categories: [
          { name: 'b', products: [] },
          {
            name: 'a',
            products: expect.arrayContaining([
              expect.objectContaining({
                ...product,
                name: 'x',
                soldOut: true,
                allergens: ['milk'],
              }),
              expect.objectContaining({ ...product, name: 'y', soldOut: false, allergens: null }),
            ]) as unknown,
          },
        ],
        promotions: [
          {
            ...{ name: 'H', discount: { type: 'none' }, weekdays: [1], startTime: '17:00' },
            ...{ firstDate: null, lastDate: '2027-01-31', enabled: true, productIds: [] },
            categoryIds: [rows[0]?.content.categories[0]?.id],
          },
        ],
      });
      const change = async (sql: string, problem: string) =>
        expect(client.query(sql)).rejects.toThrow(problem);
      await change('UPDATE apps SET published_settings = NULL', 'apps_published_check');
      await change(`UPDATE app_feeds SET stage = 'other'`, 'app_feeds_stage_check');
      await client.query('DELETE FROM tenants');
      expect((await client.query('SELECT 1 FROM published_catalogs')).rowCount).toBe(0);
    } finally {
      await client.end();
      await old.drop();
    }
  });
});

describe('keys and AI requests', () => {
  it('are limited to what the API knows, and a key leaves with its member', async () => {
    const own = await createTemporaryDatabase();
    await own.prisma('migrate', 'deploy');
    const client = new pg.Client({ connectionString: own.url });
    await client.connect();
    try {
      await client.query(`INSERT INTO tenants (name, slug) VALUES ('A', 'a'), ('B', 'b');
        INSERT INTO users (email, display_name, password_hash) VALUES ('a@example.test', 'A', 'x');
        INSERT INTO tenant_memberships (tenant_id, user_id, role)
          SELECT t.id, u.id, 'owner' FROM tenants t, users u WHERE t.slug = 'a'`);
      const key = (slug: string, access: string, hash = access) =>
        client.query(
          `INSERT INTO api_keys (tenant_id, user_id, name, access, key_hash, ending, expires_at)
           SELECT t.id, u.id, 'K', $2, $3, 'abcd', now() FROM tenants t, users u WHERE t.slug = $1`,
          [slug, access, hash],
        );
      await expect(key('a', 'owner')).rejects.toThrow('api_keys_access_check');
      await expect(key('b', 'read')).rejects.toThrow('api_keys_tenant_id_user_id_fkey');
      await key('a', 'read');
      await expect(key('a', 'operate', 'read')).rejects.toThrow('api_keys_key_hash_key');
      const request = (kind: string, status: string, tokens: number) =>
        client.query(
          `INSERT INTO ai_requests (tenant_id, kind, status, input_tokens)
           SELECT id, $1, $2, $3 FROM tenants WHERE slug = 'a'`,
          [kind, status, tokens],
        );
      await expect(request('chat', 'done', 1)).rejects.toThrow('ai_requests_kind_check');
      await expect(request('text', 'lost', 1)).rejects.toThrow('ai_requests_status_check');
      await expect(request('text', 'done', -1)).rejects.toThrow('ai_requests_tokens_check');
      await client.query('DELETE FROM tenant_memberships');
      expect((await client.query('SELECT 1 FROM api_keys')).rowCount).toBe(0);
    } finally {
      await client.end();
      await own.drop();
    }
  });
});

describe('the migration to opening hours', () => {
  it('leaves every screen always on, and refuses what cannot be', async () => {
    const old = await createTemporaryDatabase();
    const client = new pg.Client({ connectionString: old.url });
    await client.connect();
    try {
      const directory = new URL('../migrations/', import.meta.url);
      const names = (await readdir(directory)).filter((name) => /^\d/.test(name)).sort();
      const run = async (name: string) =>
        client.query(await readFile(new URL(`${name}/migration.sql`, directory), 'utf8'));
      const last = names.findIndex((name) => name.endsWith('_opening_hours_and_tv'));
      for (const name of names.slice(0, last)) await run(name);
      await client.query(`
        INSERT INTO tenants (name, slug) VALUES ('A', 'a'), ('B', 'b');
        INSERT INTO locations (tenant_id, name, timezone, location_type)
          SELECT id, 'L', 'Europe/Brussels', 'permanent' FROM tenants;
        INSERT INTO players (tenant_id, name) SELECT id, 'S' FROM tenants;
        INSERT INTO player_commands (tenant_id, player_id, command_type, expires_at)
          SELECT tenant_id, id, 'reboot', now() FROM players`);
      for (const name of names.slice(last)) await run(name);

      const { rows } = await client.query(
        `SELECT DISTINCT l.opening_hours AS open, l.download_hours AS night, l.restart_at AS restart,
           p.screen_hours AS hours, p.tv_off AS off
         FROM locations l JOIN players p USING (tenant_id)`,
      );
      expect(rows).toEqual([
        { open: null, night: null, restart: null, hours: { mode: 'location' }, off: 'cec' },
      ]);
      const change = async (sql: string, problem: string) =>
        expect(client.query(sql)).rejects.toThrow(problem);
      await change(`UPDATE locations SET restart_at = '24:00'`, 'locations_restart_at_check');
      await change(`UPDATE locations SET opening_hours = '[]'`, 'locations_opening_hours_check');
      await change(`UPDATE players SET screen_hours = '{}'`, 'players_screen_hours_check');
      await change(`UPDATE players SET tv_off = 'throw'`, 'players_tv_off_check');
      await change(
        `UPDATE player_commands SET command_type = 'explode'`,
        'player_commands_command_type_check',
      );
      await client.query(`UPDATE player_commands SET command_type = 'tv_off'`);
      const moment = `INSERT INTO moments (tenant_id, name, action, active_when)
        SELECT id, 'M', '{"type": "volume", "volume": 40}', '{}' FROM tenants`;
      await change(moment.replace('"volume",', '"dance",'), 'moments_action_check');
      await client.query(moment);
      const target = `INSERT INTO moment_targets (tenant_id, moment_id, player_id)
        SELECT m.tenant_id, m.id, p.id FROM moments m JOIN players p`;
      // A screen of another customer.
      await change(
        `${target} ON p.tenant_id <> m.tenant_id`,
        'moment_targets_tenant_id_player_id_fkey',
      );
      await client.query(`${target} USING (tenant_id)`);
      await change('UPDATE moment_targets SET player_id = NULL', 'moment_targets_one_check');
      await client.query('DELETE FROM tenants');
      expect((await client.query('SELECT 1 FROM moment_targets')).rowCount).toBe(0);
    } finally {
      await client.end();
      await old.drop();
    }
  });
});
