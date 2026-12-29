import { randomUUID } from 'node:crypto';
import type { ErrorEnvelope } from '@dsignos/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { hashToken } from '../src/identity/tokens.js';
import { bodyOf, Harness, PASSWORD } from './support/harness.js';

let harness: Harness;
beforeAll(async () => {
  harness = await Harness.start();
});
afterAll(() => harness.stop());

const NEW_PASSWORD = 'a completely new one';
const actionsOf = async (userId: string) =>
  (
    await harness.db.auditLog.findMany({ where: { actorUserId: userId }, orderBy: { id: 'asc' } })
  ).map((entry) => entry.action);

describe('login', () => {
  it('sets protected cookies and stores only hashes', async () => {
    const user = await harness.createUser();
    const client = harness.client();
    const response = await client
      .post('/auth/login', { email: user.email.toUpperCase(), password: PASSWORD })
      .expect(204);

    expect(response.headers).toMatchObject({
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
    });
    const cookies = response.headers['set-cookie'] as unknown as string[];
    expect(cookies).toHaveLength(2);
    for (const cookie of cookies) expect(cookie).toMatch(/HttpOnly; SameSite=Strict/);
    expect(cookies[1]).toContain('Path=/api/v1/auth;');

    const session = await harness.db.session.findFirstOrThrow({
      where: { userId: user.id },
      include: { refreshTokens: true },
    });
    const stored = JSON.stringify(session);
    for (const token of client.cookies.values()) {
      expect(stored).not.toContain(token);
      expect(stored).toContain(hashToken(token));
    }
    const body = await bodyOf(client.get('/auth/me').expect(200));
    expect(body).toEqual({
      user: { id: user.id, email: user.email, displayName: 'Test', platformRole: 'user' },
      mfa: { enabled: false, verified: false, required: false },
      tenants: [],
    });
    expect(await actionsOf(user.id)).toEqual(['auth.login']);
  });

  it('answers the same for a wrong password, an unknown address and an account without password', async () => {
    const user = await harness.createUser();
    const pending = await harness.db.user.create({
      data: { email: `${randomUUID()}@example.test`, displayName: 'Pending' },
    });
    const messages = [];
    for (const email of [user.email, `${randomUUID()}@example.test`, pending.email]) {
      const { error } = await bodyOf<ErrorEnvelope>(
        harness.client().post('/auth/login', { email, password: 'wrong password' }).expect(401),
      );
      messages.push(error.message);
    }
    expect(new Set(messages).size).toBe(1);
    expect(await actionsOf(user.id)).toEqual(['auth.login_failed']);
  });

  it('blocks guessing from one address, without locking out the owner of the account', async () => {
    const user = await harness.createUser();
    const attacker = harness.client();
    for (let attempt = 0; attempt < 10; attempt++) {
      await attacker.post('/auth/login', { email: user.email, password: 'wrong' }).expect(401);
    }
    const blocked = { email: user.email, password: PASSWORD };
    const body = await bodyOf(attacker.post('/auth/login', blocked).expect(429));
    expect(body).toMatchObject({ error: { code: 'TOO_MANY_REQUESTS' } });
    await harness.client().post('/auth/login', blocked).expect(204);
  });

  it('rejects unknown fields and never repeats input', async () => {
    const { text } = await harness
      .client()
      .post('/auth/login', { email: 'no-address', password: 'hunter2-secret', admin: true })
      .expect(400);
    expect(text).toContain('email');
    expect(text).not.toContain('hunter2');
  });
});

describe('cross-site requests', () => {
  it('are refused when they change something', async () => {
    const client = await harness.login(await harness.createUser());
    const cookie = [...client.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    const logout = () =>
      request(harness.app.getHttpServer()).post('/api/v1/auth/logout').set('Cookie', cookie);
    await logout().set('Origin', 'https://evil.example').expect(403);
    await logout().set('Origin', 'null').expect(403);
    await logout().expect(403);
    await client.get('/auth/me').expect(200);
  });

  it('cannot log a visitor in on another account', async () => {
    const user = await harness.createUser();
    await request(harness.app.getHttpServer())
      .post('/api/v1/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email: user.email, password: PASSWORD })
      .expect(403);
  });
});

describe('sessions', () => {
  it('rotate both tokens on refresh', async () => {
    const client = await harness.login(await harness.createUser());
    const before = new Map(client.cookies);
    await client.post('/auth/refresh').expect(204);
    for (const [name, value] of client.cookies) expect(value).not.toBe(before.get(name));
    await client.get('/auth/me').expect(200);

    client.cookies = before;
    await client.get('/auth/me').expect(401);
  });

  it('survive two tabs that refresh at once', async () => {
    const client = await harness.login(await harness.createUser());
    const before = new Map(client.cookies);
    const other = harness.client();
    other.cookies = new Map(before);
    const responses = await Promise.all([
      client.post('/auth/refresh'),
      other.post('/auth/refresh'),
    ]);
    expect(responses.map(({ status }) => status).sort()).toEqual([204, 409]);
    const winner = responses[0].status === 204 ? client : other;
    await winner.get('/auth/me').expect(200);
  });

  it('end when an old refresh token is used again later', async () => {
    const user = await harness.createUser();
    const client = await harness.login(user);
    const stolen = harness.client();
    stolen.cookies = new Map(client.cookies);
    await client.post('/auth/refresh').expect(204);
    await harness.db.refreshToken.updateMany({
      where: { session: { userId: user.id }, consumedAt: { not: null } },
      data: { consumedAt: new Date(Date.now() - 60_000) },
    });

    await stolen.post('/auth/refresh').expect(401);
    await client.get('/auth/me').expect(401);
    await client.post('/auth/refresh').expect(401);
    expect(await actionsOf(user.id)).toContain('auth.refresh_token_reused');
  });

  it.each([
    ['access token', { accessExpiresAt: new Date(0) }],
    ['whole session', { expiresAt: new Date(0) }],
  ])('stop working when the %s expires', async (_name, data) => {
    const user = await harness.createUser();
    const client = await harness.login(user);
    await harness.db.session.updateMany({ where: { userId: user.id }, data });
    await client.get('/auth/me').expect(401);
    await client.post('/auth/refresh').expect('expiresAt' in data ? 401 : 204);
  });

  it('end on logout, also for a copied cookie', async () => {
    const user = await harness.createUser();
    const client = await harness.login(user);
    const copy = harness.client();
    copy.cookies = new Map(client.cookies);
    await client.post('/auth/logout').expect(204);
    expect(client.cookies.size).toBe(0);
    await copy.get('/auth/me').expect(401);
    await copy.post('/auth/refresh').expect(401);
    expect(await actionsOf(user.id)).toEqual(['auth.login', 'auth.logout']);
  });
});

describe('password reset', () => {
  it('replaces the password once and ends every session', async () => {
    const user = await harness.createUser();
    const session = await harness.login(user);
    const client = harness.client();
    await client.post('/auth/password-reset', { email: user.email }).expect(202);
    const token = await harness.tokenFor(user.email);

    await client.post('/auth/password-reset/confirm', { token, password: 'too short' }).expect(400);
    await client
      .post('/auth/password-reset/confirm', { token, password: NEW_PASSWORD })
      .expect(204);
    await client
      .post('/auth/password-reset/confirm', { token, password: NEW_PASSWORD })
      .expect(400);

    await session.get('/auth/me').expect(401);
    await session.post('/auth/refresh').expect(401);
    await client.post('/auth/login', { email: user.email, password: PASSWORD }).expect(401);
    await client.post('/auth/login', { email: user.email, password: NEW_PASSWORD }).expect(204);
    expect(await actionsOf(user.id)).toEqual(
      expect.arrayContaining(['auth.password_reset_requested', 'auth.password_set']),
    );
  });

  it('refuses an expired link', async () => {
    const user = await harness.createUser();
    const client = harness.client();
    await client.post('/auth/password-reset', { email: user.email }).expect(202);
    const token = await harness.tokenFor(user.email);
    await harness.db.passwordResetToken.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(0) },
    });
    await client
      .post('/auth/password-reset/confirm', { token, password: NEW_PASSWORD })
      .expect(400);
  });

  it('does not reveal that an address is unknown, and limits mails per address', async () => {
    const email = `${randomUUID()}@example.test`;
    for (let attempt = 0; attempt < 3; attempt++) {
      await harness.client().post('/auth/password-reset', { email }).expect(202);
    }
    await harness.client().post('/auth/password-reset', { email }).expect(429);
    expect(harness.mails.filter(({ to }) => to === email)).toEqual([]);
  });
});

it('delivers a real mail over SMTP', async () => {
  const real = await Harness.start({ realMail: true });
  try {
    const user = await real.createUser();
    await real.client().post('/auth/password-reset', { email: user.email }).expect(202);
    const inbox = `http://localhost:${process.env.MAILPIT_HOST_PORT ?? 8025}/api/v1/search`;
    await vi.waitFor(
      async () => {
        const response = await fetch(`${inbox}?query=${encodeURIComponent(`to:${user.email}`)}`);
        const { messages } = (await response.json()) as { messages: { Subject: string }[] };
        expect(messages.map((message) => message.Subject)).toEqual([
          'Kies een nieuw wachtwoord voor DSignOS',
        ]);
      },
      { timeout: 8_000, interval: 200 },
    );
  } finally {
    await real.stop();
  }
});
