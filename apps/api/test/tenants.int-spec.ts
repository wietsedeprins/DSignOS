import { randomUUID } from 'node:crypto';
import type {
  AuditEntry,
  ErrorEnvelope,
  Location,
  Member,
  Page,
  TenantRole,
} from '@dsignos/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bodyOf, Harness } from './support/harness.js';

let harness: Harness;
beforeAll(async () => {
  harness = await Harness.start();
});
afterAll(() => harness.stop());

const newMember = (role: TenantRole) => ({
  email: `${randomUUID()}@example.test`,
  displayName: 'New',
  role,
});

describe('isolation between tenants', () => {
  it('hides, protects and keeps records of another tenant', async () => {
    const [tenantA, tenantB] = [await harness.createTenant(), await harness.createTenant()];
    const ownerA = await harness.member(tenantA, 'owner');
    const ownerB = await harness.member(tenantB, 'owner');
    const { id: location } = await bodyOf<Location>(
      ownerB.post('/locations', { name: 'Secret B' }).expect(201),
    );
    const memberB = ownerB.account.id;

    // With the own tenant selected, ids of the other tenant do not exist.
    await ownerA.get(`/locations/${location}`).expect(404);
    await ownerA.patch(`/locations/${location}`, { name: 'Taken' }).expect(404);
    await ownerA.delete(`/locations/${location}`).expect(404);
    await ownerA.patch(`/members/${memberB}`, { role: 'viewer' }).expect(404);
    await ownerA.delete(`/members/${memberB}`).expect(404);
    const cursors = await ownerA.get(`/locations?cursor=${randomUUID().replace(/^./, '0')}`);
    expect((cursors.body as Page<Location>).items).toEqual([]);
    for (const path of ['/locations', '/members', '/audit-logs']) {
      const { text } = await ownerA.get(path).expect(200);
      expect(text).not.toContain(location);
      expect(text).not.toContain(memberB);
    }

    // Selecting the other tenant is refused on every endpoint.
    const intruder = ownerA.inTenant(tenantB);
    await intruder.get('/tenants/current').expect(403);
    await intruder.patch('/tenants/current', { name: 'Taken' }).expect(403);
    await intruder.get('/locations').expect(403);
    await intruder.post('/locations', { name: 'Mine' }).expect(403);
    await intruder.get(`/locations/${location}`).expect(403);
    await intruder.patch(`/locations/${location}`, { name: 'Taken' }).expect(403);
    await intruder.delete(`/locations/${location}`).expect(403);
    await intruder.get('/members').expect(403);
    await intruder.post('/members', newMember('owner')).expect(403);
    await intruder.patch(`/members/${memberB}`, { role: 'viewer' }).expect(403);
    await intruder.delete(`/members/${memberB}`).expect(403);
    await intruder.get('/audit-logs').expect(403);

    const after = await ownerB.get(`/locations/${location}`).expect(200);
    expect((after.body as Location).name).toBe('Secret B');
  });

  it('does not accept a tenant from the body, and answers alike for tenants that do not exist', async () => {
    const [tenantA, tenantB] = [await harness.createTenant(), await harness.createTenant()];
    const owner = await harness.member(tenantA, 'owner');
    await owner.post('/locations', { name: 'X', tenantId: tenantB }).expect(400);
    await owner.patch('/tenants/current', { id: tenantB }).expect(400);

    const message = async (id: string) => {
      const { error } = await bodyOf<ErrorEnvelope>(
        owner.inTenant(id).get('/locations').expect(403),
      );
      return error.message;
    };
    expect(await message(tenantB)).toBe(await message(randomUUID()));
    await owner.inTenant('nonsense').get('/locations').expect(400);
  });

  it('needs a login', async () => {
    const tenant = await harness.createTenant();
    await harness.client().inTenant(tenant).get('/locations').expect(401);
  });

  it('closes a suspended tenant', async () => {
    const tenant = await harness.createTenant();
    const owner = await harness.member(tenant, 'owner');
    await harness.db.tenant.update({ where: { id: tenant }, data: { status: 'suspended' } });
    await owner.get('/tenants/current').expect(403);
  });
});

describe('roles', () => {
  it.each([
    ['owner', [200, 200, 201, 200, 201, 200]],
    ['admin', [200, 200, 201, 200, 201, 200]],
    ['editor', [200, 200, 403, 403, 403, 403]],
    ['viewer', [200, 200, 403, 403, 403, 403]],
    ['advertiser', [200, 403, 403, 403, 403, 403]],
  ] as const)('%s gets exactly its permissions', async (role, expected) => {
    const client = await harness.member(await harness.createTenant(), role);
    const responses = [
      await client.get('/tenants/current'),
      await client.get('/locations'),
      await client.post('/locations', { name: 'New' }),
      await client.get('/members'),
      await client.post('/members', newMember('viewer')),
      await client.get('/audit-logs'),
    ];
    expect(responses.map(({ status }) => status)).toEqual(expected);
  });

  it('keep owners in the hands of owners', async () => {
    const tenant = await harness.createTenant();
    const owner = await harness.member(tenant, 'owner');
    const admin = await harness.member(tenant, 'admin');
    await admin.post('/members', newMember('owner')).expect(403);
    await admin.patch(`/members/${admin.account.id}`, { role: 'owner' }).expect(403);
    await admin.patch(`/members/${owner.account.id}`, { role: 'viewer' }).expect(403);
    await admin.delete(`/members/${owner.account.id}`).expect(403);

    await owner.delete(`/members/${owner.account.id}`).expect(409);
    await owner.patch(`/members/${owner.account.id}`, { role: 'admin' }).expect(409);
    await owner.patch(`/members/${admin.account.id}`, { role: 'owner' }).expect(200);
    await owner.delete(`/members/${owner.account.id}`).expect(204);
    await owner.get('/members').expect(403);
  });

  it('leave one owner when two owners remove each other at once', async () => {
    const tenant = await harness.createTenant();
    const [a, b] = [await harness.member(tenant, 'owner'), await harness.member(tenant, 'owner')];
    const responses = await Promise.all([
      a.delete(`/members/${b.account.id}`),
      b.delete(`/members/${a.account.id}`),
    ]);
    expect(responses.map(({ status }) => status).sort()).toEqual([204, 403]);
    expect(await harness.db.tenantMembership.count({ where: { tenantId: tenant } })).toBe(1);
  });
});

describe('members', () => {
  it('get a link to choose a password when they are new', async () => {
    const tenant = await harness.createTenant();
    const owner = await harness.member(tenant, 'owner');
    const input = newMember('editor');
    const added = await owner.post('/members', input).expect(201);
    expect(added.body).toMatchObject({ email: input.email, role: 'editor', pending: true });
    await owner.post('/members', input).expect(409);

    const password = 'chosen by the member';
    const token = await harness.tokenFor(input.email);
    const client = harness.client();
    await client.post('/auth/password-reset/confirm', { token, password }).expect(204);
    await client.post('/auth/login', { email: input.email, password }).expect(204);
    await client.inTenant(tenant).get('/locations').expect(200);
    const { items } = await bodyOf<Page<Member>>(owner.get('/members').expect(200));
    expect(items.map((member) => member.pending)).toEqual([false, false]);
  });

  it('keep their own name and password when they already have an account', async () => {
    const existing = await harness.createUser();
    const owner = await harness.member(await harness.createTenant(), 'owner');
    const input = { ...newMember('viewer'), email: existing.email };
    const body = await bodyOf(owner.post('/members', input).expect(201));
    expect(body).toMatchObject({ displayName: 'Test', pending: false });
    expect(harness.mails.findLast(({ to }) => to === existing.email)?.text).not.toContain('#');
  });
});

describe('locations', () => {
  it('can be created, changed, paged and deleted, with an audit trail', async () => {
    const owner = await harness.member(await harness.createTenant(), 'owner');
    const created: Location[] = [];
    for (const name of ['A', 'B', 'C']) {
      created.push(
        await bodyOf<Location>(
          owner.post('/locations', { name, address: { city: 'Gent', country: 'BE' } }).expect(201),
        ),
      );
    }
    expect(created[0]).toMatchObject({ timezone: 'Europe/Brussels', locationType: 'permanent' });

    const first = (await owner.get('/locations?limit=2').expect(200)).body as Page<Location>;
    const rest = (await owner.get(`/locations?limit=2&cursor=${first.nextCursor}`).expect(200))
      .body as Page<Location>;
    expect(rest.nextCursor).toBeNull();
    expect([...first.items, ...rest.items].map(({ id }) => id).sort()).toEqual(
      created.map(({ id }) => id).sort(),
    );

    const id = created[0]?.id;
    await owner.patch(`/locations/${id}`, { timezone: 'Mars/Base' }).expect(400);
    const changed = await owner.patch(`/locations/${id}`, { timezone: 'Europe/Paris' }).expect(200);
    expect(changed.body).toMatchObject({ name: 'A', timezone: 'Europe/Paris' });
    await owner.delete(`/locations/${id}`).expect(204);
    await owner.get(`/locations/${id}`).expect(404);

    const log = (await owner.get('/audit-logs?limit=2').expect(200)).body as Page<AuditEntry>;
    expect(log.items.map(({ action }) => action)).toEqual(['location.deleted', 'location.updated']);
    expect(log.items[0]).toMatchObject({ actorUserId: owner.account.id, resourceId: id });
    const older = await owner.get(`/audit-logs?cursor=${log.nextCursor}`).expect(200);
    expect((older.body as Page<AuditEntry>).items).toHaveLength(3);
  });
});
