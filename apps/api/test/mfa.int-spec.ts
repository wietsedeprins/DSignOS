import type { CurrentUser, ErrorEnvelope, MfaRecovery, MfaSetup } from '@dsignos/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { stepAt, totpCode } from '../src/identity/totp.js';
import { type Account, bodyOf, type Client, Harness, PASSWORD } from './support/harness.js';

let harness: Harness;
beforeAll(async () => {
  harness = await Harness.start();
});
afterAll(() => harness.stop());

const fromBase32 = (text: string) => {
  const bits = [...text].map((letter) =>
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(letter).toString(2).padStart(5, '0'),
  );
  return Buffer.from((bits.join('').match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
};

/** The code of the app now, or of a later period. The API accepts one period ahead. */
const codeOf = (secret: string, ahead = 0) =>
  totpCode(fromBase32(secret), stepAt(Date.now()) + ahead);

async function enrol(client: Client) {
  const { secret } = await bodyOf<MfaSetup>(
    client.post('/auth/mfa/setup', { password: PASSWORD }).expect(200),
  );
  const { recoveryCodes } = await bodyOf<MfaRecovery>(
    client.post('/auth/mfa/enable', { code: codeOf(secret, -1) }).expect(200),
  );
  return { secret, recoveryCodes };
}

const login = (account: Account, code?: string, client = harness.client()) =>
  client.post('/auth/login', { email: account.email, password: PASSWORD, ...(code && { code }) });

describe('the second step', () => {
  it('is what staff need before they reach anything of the platform', async () => {
    const tenantId = await harness.createTenant();
    const account = await harness.createUser('platform_admin');
    const admin = await harness.login(account);
    await admin.get('/platform/tenants').expect(403);
    const support = { tenantId, reason: 'Klant ziet zijn locaties niet' };
    await admin.post('/platform/support-sessions', support).expect(403);
    const before = await bodyOf<CurrentUser>(admin.get('/auth/me').expect(200));
    expect(before.mfa).toEqual({ enabled: false, verified: false, required: true });

    const elsewhere = await harness.login(account);
    await enrol(admin);
    await admin.get('/platform/tenants').expect(200);
    await admin.post('/platform/support-sessions', support).expect(201);
    await admin.inTenant(tenantId).get('/locations').expect(200);
    // That login knew only the password.
    await elsewhere.get('/auth/me').expect(401);
    await admin.post('/auth/refresh').expect(204);
    await admin.get('/platform/tenants').expect(200);
  });

  it('is asked for only after the right password, and a code works once', async () => {
    const account = await harness.createUser();
    const { secret } = await enrol(await harness.login(account));
    const missing = await bodyOf<ErrorEnvelope>(login(account).expect(401));
    expect(missing.error.code).toBe('MFA_REQUIRED');
    const wrong = await bodyOf<ErrorEnvelope>(
      harness
        .client()
        .post('/auth/login', { email: account.email, password: 'wrong', code: codeOf(secret) })
        .expect(401),
    );
    expect(wrong.error.code).toBe('UNAUTHORIZED');

    const code = codeOf(secret);
    const answers = await Promise.all([1, 2, 3].map(() => login(account, code)));
    expect(answers.map(({ status }) => status).sort()).toEqual([204, 401, 401]);
    await login(account, codeOf(secret, -1)).expect(401);
    await login(account, codeOf(secret, 1)).expect(204);
  });

  it('can be passed once with each recovery code', async () => {
    const account = await harness.createUser('support_agent');
    const { recoveryCodes } = await enrol(await harness.login(account));
    expect(new Set(recoveryCodes).size).toBe(10);
    const [first = '', second = ''] = recoveryCodes;
    const client = harness.client();
    await login(account, first.toUpperCase(), client).expect(204);
    await client.get('/platform/tenants').expect(200);
    await login(account, first).expect(401);

    const { recoveryCodes: renewed } = await bodyOf<MfaRecovery>(
      client.post('/auth/mfa/recovery-codes', { code: second }).expect(200),
    );
    await login(account, recoveryCodes[2]).expect(401);
    await login(account, renewed[0]).expect(204);
    const stored = JSON.stringify(
      await harness.db.mfaRecoveryCode.findMany({ where: { userId: account.id } }),
    );
    for (const code of renewed) expect(stored).not.toContain(code);
  });

  it('stops guessing for the whole account, from every address', async () => {
    const account = await harness.createUser();
    await enrol(await harness.login(account));
    for (let attempt = 0; attempt < 9; attempt++) await login(account, '000000').expect(401);
    await login(account, '000000').expect(429);
  });

  it('needs the password to set up, and staff cannot switch it off', async () => {
    const user = await harness.login(await harness.createUser());
    await user.post('/auth/mfa/setup', { password: 'wrong' }).expect(403);
    await user.post('/auth/mfa/enable', { code: '123456' }).expect(403);
    const { recoveryCodes } = await enrol(user);
    await user.post('/auth/mfa/setup', { password: PASSWORD }).expect(409);
    await user.post('/auth/mfa/disable', { code: '000000' }).expect(403);
    await user.post('/auth/mfa/disable', { code: recoveryCodes[0] ?? '' }).expect(204);
    const me = await bodyOf<CurrentUser>(user.get('/auth/me').expect(200));
    expect(me.mfa.enabled).toBe(false);

    const staff = await harness.login(await harness.createUser('platform_admin'));
    const codes = await enrol(staff);
    await staff.post('/auth/mfa/disable', { code: codes.recoveryCodes[0] ?? '' }).expect(403);
  });
});
