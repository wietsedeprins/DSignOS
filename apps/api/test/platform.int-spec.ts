import { randomUUID } from 'node:crypto';
import type { AuditEntry, Page, SupportSession, Tenant } from '@dsignos/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bodyOf, type Client, Harness } from './support/harness.js';

let harness: Harness;
beforeAll(async () => {
  harness = await Harness.start();
});
afterAll(() => harness.stop());

const reason = 'Klant ziet zijn locaties niet';
async function support(client: Client, tenantId: string): Promise<string> {
  const { id } = await bodyOf<SupportSession>(
    client.post('/platform/support-sessions', { tenantId, reason }).expect(201),
  );
  return id;
}

describe('customers', () => {
  it('are created by a platform admin, with an owner who gets a link', async () => {
    const admin = await harness.staff('platform_admin');
    const email = `${randomUUID()}@example.test`;
    const input = { name: 'Café', slug: randomUUID(), owner: { email, displayName: 'Eva' } };
    const tenant = await bodyOf<Tenant>(admin.post('/platform/tenants', input).expect(201));
    await admin.post('/platform/tenants', input).expect(409);

    const password = 'chosen by the owner';
    const token = await harness.tokenFor(email);
    const owner = harness.client();
    await owner.post('/auth/password-reset/confirm', { token, password }).expect(204);
    await owner.post('/auth/login', { email, password }).expect(204);
    await owner.inTenant(tenant.id).get('/members').expect(200);

    // The mail brings somebody who can set up a screen to the start, and others only inside.
    const mailTo = (address: string) =>
      vi.waitFor(() => harness.mails.find(({ to }) => to === address)?.text ?? expect.fail());
    expect(await mailTo(email)).toContain(`?welkom#${token}`);
    expect(await mailTo(email)).toContain('stap voor stap');
    const editor = { email: `${randomUUID()}@example.test`, displayName: 'E', role: 'editor' };
    await owner.inTenant(tenant.id).post('/members', editor).expect(201);
    expect(await mailTo(editor.email)).not.toContain('stap voor stap');
  });

  it('are out of reach for normal users, and support agents cannot create them', async () => {
    const input = {
      name: 'X',
      slug: randomUUID(),
      owner: { email: 'x@example.test', displayName: 'X' },
    };
    const owner = await harness.member(await harness.createTenant(), 'owner');
    await owner.get('/platform/tenants').expect(403);
    await owner.post('/platform/tenants', input).expect(403);
    const agent = await harness.staff('support_agent');
    await agent.get('/platform/tenants').expect(200);
    await agent.post('/platform/tenants', input).expect(403);
  });
});

describe('support mode', () => {
  it('is the only way in for staff, and the customer sees everything they do', async () => {
    const tenantId = await harness.createTenant();
    const owner = await harness.member(tenantId, 'owner');
    const admin = await harness.staff('platform_admin');
    const inside = admin.inTenant(tenantId);
    await inside.get('/locations').expect(403);

    const id = await support(admin, tenantId);
    await inside.get('/locations').expect(200);
    await inside.post('/locations', { name: 'Hersteld' }).expect(201);
    await admin
      .inTenant(await harness.createTenant())
      .get('/locations')
      .expect(403);
    await admin.delete(`/platform/support-sessions/${id}`).expect(204);
    await inside.get('/locations').expect(403);

    const { items } = await bodyOf<Page<AuditEntry>>(owner.get('/audit-logs').expect(200));
    expect(items.map(({ action }) => action).reverse()).toEqual([
      'support.started',
      'support.request',
      'support.request',
      'location.created',
      'support.ended',
    ]);
    for (const entry of items) {
      expect(entry).toMatchObject({ actorUserId: admin.account.id, supportReason: reason });
    }
  });

  it('is refused without a reason, for too long, or for people who are not staff', async () => {
    const tenantId = await harness.createTenant();
    const admin = await harness.staff('platform_admin');
    const start = (body: object) => admin.post('/platform/support-sessions', body);
    await start({ tenantId }).expect(400);
    await start({ tenantId, reason: '            ' }).expect(400);
    await start({ tenantId, reason, durationMinutes: 6000 }).expect(400);
    await start({ tenantId: randomUUID(), reason }).expect(404);

    const stranger = await harness.member(await harness.createTenant(), 'owner');
    await stranger.post('/platform/support-sessions', { tenantId, reason }).expect(403);
    expect(await harness.db.supportSession.count({ where: { tenantId } })).toBe(0);
  });

  it('never lets staff manage members, and agents only read', async () => {
    const tenantId = await harness.createTenant();
    const member = { email: 'staff@example.test', displayName: 'S', role: 'admin' };
    const admin = await harness.staff('platform_admin');
    await support(admin, tenantId);
    await admin.inTenant(tenantId).post('/members', member).expect(403);

    const agent = await harness.staff('support_agent');
    await support(agent, tenantId);
    await agent.inTenant(tenantId).get('/locations').expect(200);
    await agent.inTenant(tenantId).post('/locations', { name: 'X' }).expect(403);
  });

  it('ends on expiry, on logout and when someone stops being staff', async () => {
    const tenantId = await harness.createTenant();
    const admin = await harness.staff('platform_admin');
    const inside = admin.inTenant(tenantId);
    const id = await support(admin, tenantId);

    // Another login of the same person, who then has to use the app there too.
    await harness.db.user.update({ where: { id: admin.account.id }, data: { mfaEnabledAt: null } });
    const elsewhere = (await harness.login(admin.account)).inTenant(tenantId);
    await harness.passSecondStep(admin.account.id);
    await elsewhere.get('/locations').expect(403);
    await elsewhere.delete(`/platform/support-sessions/${id}`).expect(404);

    const past = new Date(Date.now() - 1000);
    await harness.db.supportSession.update({
      where: { id },
      data: { createdAt: new Date(0), expiresAt: past },
    });
    await inside.get('/locations').expect(403);

    await support(admin, tenantId);
    await inside.get('/locations').expect(200);
    await harness.db.user.update({
      where: { id: admin.account.id },
      data: { platformRole: 'user' },
    });
    await inside.get('/locations').expect(403);
  });
});
