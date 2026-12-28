// Creates the first platform administrator. No password is set or printed: the person chooses one
// through "Wachtwoord vergeten" on the dashboard, which proves that the address is theirs.
import pg from 'pg';
import { createDatabase } from './index.js';

const [email, displayName] = process.argv.slice(2);
if (!email?.includes('@') || !displayName) {
  throw new Error('Usage: pnpm db:create-admin <email> "<name>"');
}
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing.');

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const db = createDatabase(pool);
try {
  await db.$transaction(async (tx) => {
    const user = await tx.user.upsert({
      where: { email: email.toLowerCase() },
      create: { email: email.toLowerCase(), displayName, platformRole: 'platform_admin' },
      update: { platformRole: 'platform_admin' },
    });
    await tx.auditLog.create({
      data: { action: 'user.made_platform_admin', resourceType: 'user', resourceId: user.id },
    });
  });
  console.log('Done. Now choose a password through "Wachtwoord vergeten" on the dashboard.');
} finally {
  await db.$disconnect();
  await pool.end();
}
