// Fills a development database with two customers and one account per role.
import pg from 'pg';
import { createDatabase, hashPassword } from './index.js';

const { DATABASE_URL, NODE_ENV, SEED_PASSWORD } = process.env;
if (NODE_ENV !== 'development') throw new Error('Seeding needs NODE_ENV=development.');
if (!DATABASE_URL) throw new Error('DATABASE_URL is missing.');
if (!SEED_PASSWORD) throw new Error('SEED_PASSWORD is missing. Run pnpm env:init.');

const TENANTS = [
  { slug: 'cafe-demo', name: 'Café Demo' },
  { slug: 'winkel-demo', name: 'Winkel Demo' },
];
const ROLES = ['owner', 'admin', 'editor', 'viewer', 'advertiser'];

const pool = new pg.Pool({ connectionString: DATABASE_URL });
const db = createDatabase(pool);
const passwordHash = await hashPassword(SEED_PASSWORD);

async function saveUser(email: string, displayName: string, platformRole = 'user') {
  const data = { displayName, platformRole, passwordHash };
  console.log(`  ${email}`);
  return db.user.upsert({ where: { email }, create: { email, ...data }, update: data });
}

try {
  console.log('Accounts, all with SEED_PASSWORD from deploy/.env:');
  await saveUser('platform@dsignos.test', 'Platformbeheerder', 'platform_admin');
  await saveUser('support@dsignos.test', 'Supportmedewerker', 'support_agent');
  for (const { slug, name } of TENANTS) {
    const tenant = await db.tenant.upsert({
      where: { slug },
      create: { slug, name },
      update: { name },
    });
    for (const role of ROLES) {
      const user = await saveUser(`${role}@${slug}.test`, `${name} (${role})`);
      const key = { tenantId: tenant.id, userId: user.id };
      await db.tenantMembership.upsert({
        where: { tenantId_userId: key },
        create: { ...key, role, outageMail: role === 'owner' },
        update: { role },
      });
    }
    if ((await db.location.count({ where: { tenantId: tenant.id } })) === 0) {
      await db.location.create({ data: { tenantId: tenant.id, name: `${name} Gent` } });
    }
  }
} finally {
  await db.$disconnect();
  await pool.end();
}
