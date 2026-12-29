// For somebody who lost both the phone and the recovery codes. Make sure who is asking first: after
// this, the password alone is enough to set up a new phone.
import pg from 'pg';
import { createDatabase } from './index.js';

const [email] = process.argv.slice(2);
if (!email?.includes('@')) throw new Error('Usage: pnpm db:reset-mfa <email>');
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing.');

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const db = createDatabase(pool);
try {
  await db.$transaction(async (tx) => {
    const user = await tx.user.update({
      where: { email: email.toLowerCase() },
      data: { mfaSecret: null, mfaEnabledAt: null, mfaLastStep: null },
    });
    await tx.mfaRecoveryCode.deleteMany({ where: { userId: user.id } });
    await tx.session.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await tx.auditLog.create({
      data: { action: 'auth.mfa_reset', resourceType: 'user', resourceId: user.id },
    });
  });
  console.log('Done. The next login asks to set up the second step again.');
} finally {
  await db.$disconnect();
  await pool.end();
}
