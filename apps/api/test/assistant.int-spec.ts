import { randomUUID } from 'node:crypto';
import type { AddressInfo, Server } from 'node:net';
import type {
  ApiKey,
  AuditEntry,
  Catalog,
  CreatedApiKey,
  Page,
  Playlist,
  ProgramSegment,
} from '@dsignos/contracts';
import { Client as Assistant, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOwner, newPlayer, pairDevice } from './support/device.js';
import { bodyOf, type Client, Harness } from './support/harness.js';

let harness: Harness;
let address: URL;
beforeAll(async () => {
  harness = await Harness.start();
  await harness.app.listen(0, '127.0.0.1');
  const { port } = (harness.app.getHttpServer() as Server).address() as AddressInfo;
  address = new URL(`http://127.0.0.1:${port}/api/v1/mcp`);
});
afterAll(() => harness.stop());

const newKey = (client: Client, changes: object = {}) =>
  bodyOf<CreatedApiKey>(
    client.post('/api-keys', { name: 'Hulp', access: 'operate', days: 30, ...changes }).expect(201),
  );

/** A real client, as an assistant uses it, of the newest or of the previous protocol. */
async function connect(key: string, mode: 'legacy' | 'auto' = 'auto'): Promise<Assistant> {
  const assistant = new Assistant({ name: 'test', version: '1' }, { versionNegotiation: { mode } });
  const headers = { Authorization: `Bearer ${key}` };
  await assistant.connect(new StreamableHTTPClientTransport(address, { requestInit: { headers } }));
  return assistant;
}

interface Answer {
  isError?: boolean | undefined;
  content: { type: string; text?: string }[];
}
async function use(assistant: Assistant, name: string, input: object = {}) {
  const { isError = false, content } = (await assistant.callTool({
    ...{ name, arguments: { ...input } },
  })) as Answer;
  const text = content[0]?.text ?? '';
  return { isError, text };
}
async function ok<T>(assistant: Assistant, name: string, input: object = {}): Promise<T> {
  const { isError, text } = await use(assistant, name, input);
  expect({ name, isError, text: isError ? text : '' }).toEqual({ name, isError: false, text: '' });
  return JSON.parse(text) as T;
}

/** A customer with a screen, a published playlist and a key. */
async function setUp(changes: object = {}) {
  const { owner, tenantId } = await createOwner(harness);
  const screen = await newPlayer(owner, { name: 'Toog' });
  await pairDevice(harness, owner, screen.id);
  const { id } = await bodyOf<Playlist>(owner.post('/playlists', { name: 'Lunch' }).expect(201));
  const items = [{ mediaId: await harness.readyMedia(tenantId) }];
  await owner.patch(`/playlists/${id}`, { items }).expect(200);
  await owner.post(`/playlists/${id}/publish`).expect(200);
  const key = await newKey(owner, changes);
  return {
    ...{ owner, tenantId, screenId: screen.id, key, assistant: await connect(key.key) },
    show: { content: { type: 'playlist', id }, targets: [{ type: 'player', id: screen.id }] },
  };
}

const bare = (key: string | null, body: object = {}) => {
  const call = request(address.origin)
    .post(address.pathname)
    .set('Accept', 'application/json, text/event-stream');
  if (key !== null) call.set('Authorization', `Bearer ${key}`);
  return call.send(body);
};
const LIST = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };

const LOOKING = [
  ...['get_organisation', 'get_screen_program', 'list_content', 'list_products'],
  ...['list_schedules', 'list_screen_groups', 'list_screens'],
];
const CHANGING = [
  ...[
    'plan_content',
    'send_command',
    'publish_products',
    'set_price',
    'set_sold_out',
    'show_now',
    'switch_schedule',
  ],
];

describe('keys', () => {
  it('are shown once, stored as a hash, and leave a trace', async () => {
    const { owner, tenantId } = await createOwner(harness);
    const { key, ...made } = await newKey(owner);
    expect(key).toMatch(/^dsk_[\w-]{40,}$/);
    expect(made).toMatchObject({ name: 'Hulp', ending: key.slice(-4), lastUsedAt: null });
    const listed = await owner.get('/api-keys').expect(200);
    expect(listed.body).toEqual([made]);
    const stored = await harness.db.apiKey.findFirstOrThrow({ where: { tenantId } });
    expect(JSON.stringify(stored)).not.toContain(key.slice(4));
    await owner.delete(`/api-keys/${made.id}`).expect(204);
    await owner.delete(`/api-keys/${made.id}`).expect(404);
    const audit = await owner.get('/audit-logs').expect(200);
    const trace = (audit.body as Page<AuditEntry>).items.filter((it) => it.resourceId === made.id);
    expect(trace.map(({ action }) => action)).toEqual(['api_key.revoked', 'api_key.created']);
    expect(JSON.stringify(audit.body)).not.toContain(key.slice(4));
  });

  it('are made by owners and admins, not by others and not by support', async () => {
    const { tenantId } = await createOwner(harness);
    for (const role of ['editor', 'viewer'] as const) {
      const member = await harness.member(tenantId, role);
      await member.get('/api-keys').expect(403);
      await member.post('/api-keys', { name: 'X', access: 'read', days: 1 }).expect(403);
    }
    await newKey(await harness.member(tenantId, 'admin'));
    const admin = await harness.staff('platform_admin');
    const support = { tenantId, reason: 'Klant vraagt hulp bij sleutels' };
    await admin.post('/platform/support-sessions', support).expect(201);
    await admin.inTenant(tenantId).get('/players').expect(200);
    await admin.inTenant(tenantId).get('/api-keys').expect(403);
  });

  it('have an end, and there are not too many', async () => {
    const { owner } = await createOwner(harness);
    for (const changes of [{ days: 366 }, { days: 0 }, { access: 'owner' }, { name: '' }]) {
      const body = { name: 'X', access: 'read', days: 1, ...changes };
      await owner.post('/api-keys', body).expect(400);
    }
    const made = await Promise.all(
      Array.from({ length: 22 }, () =>
        owner.post('/api-keys', { name: 'X', access: 'read', days: 1 }),
      ),
    );
    expect(made.filter(({ status }) => status === 201)).toHaveLength(20);
    expect(made.filter(({ status }) => status === 409)).toHaveLength(2);
  });

  it('are the only way in for an assistant, and open nothing else', async () => {
    const { key, owner, tenantId } = await setUp();
    await bare(key.key, LIST).expect(200);
    const { headers } = await bare(null, LIST).expect(401);
    expect(headers['www-authenticate']).toContain('Bearer');
    await bare('dsk_wrong', LIST).expect(401);
    await owner.post('/mcp', LIST).expect(401);
    const elsewhere = request(address.origin)
      .get('/api/v1/players')
      .set('Authorization', `Bearer ${key.key}`)
      .set('X-Tenant-Id', tenantId);
    await elsewhere.expect(401);
  });

  it('stop when they are revoked, too old, or the customer is suspended', async () => {
    const [revoked, old, suspended] = [await setUp(), await setUp(), await setUp()];
    await revoked.owner.delete(`/api-keys/${revoked.key.id}`).expect(204);
    await harness.db.apiKey.update({
      where: { id: old.key.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await harness.db.tenant.update({
      where: { id: suspended.tenantId },
      data: { status: 'suspended' },
    });
    for (const { key } of [revoked, old, suspended]) await bare(key.key, LIST).expect(401);
  });

  it('never do more than who made them may do now', async () => {
    const { tenantId } = await createOwner(harness);
    const admin = await harness.member(tenantId, 'admin');
    const { key } = await newKey(admin);
    const toolsOf = async () => (await (await connect(key)).listTools()).tools.map((it) => it.name);
    expect((await toolsOf()).sort()).toEqual([...LOOKING, ...CHANGING].sort());
    const membership = { tenantId_userId: { tenantId, userId: admin.account.id } };
    await harness.db.tenantMembership.update({ where: membership, data: { role: 'viewer' } });
    expect((await toolsOf()).sort()).toEqual(LOOKING);
    await harness.db.tenantMembership.delete({ where: membership });
    await bare(key, LIST).expect(401);
  });
});

describe('an assistant', () => {
  it.each(['legacy', 'auto'] as const)('connects and looks around (%s)', async (mode) => {
    const { key, owner, screenId, show } = await setUp({ access: 'read' });
    const assistant = await connect(key.key, mode);
    const { tools } = await assistant.listTools();
    expect(tools.map(({ name }) => name).sort()).toEqual(LOOKING);
    expect(tools.every(({ annotations }) => annotations?.readOnlyHint)).toBe(true);
    expect(await ok(assistant, 'get_organisation')).toMatchObject({
      ...{ name: 'Test', timezone: 'Europe/Brussels' },
      now: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/) as string,
    });
    expect(await ok(assistant, 'list_screens')).toMatchObject({
      ...{ more: false, screens: [{ id: screenId, name: 'Toog', group: null }] },
    });
    expect(await ok(assistant, 'list_content')).toMatchObject({
      content: [{ ...show.content, name: 'Lunch', published: true, unpublishedChanges: false }],
    });
    for (const name of ['list_screen_groups', 'list_schedules', 'list_products']) {
      await ok(assistant, name);
    }
    await ok(assistant, 'get_screen_program', { screenId });
    // A tool that this key does not have, does not exist.
    await expect(use(assistant, 'show_now', { ...show, minutes: 5 })).rejects.toThrow();
    const listed = await bodyOf<ApiKey[]>(owner.get('/api-keys').expect(200));
    expect(listed[0]?.lastUsedAt).not.toBeNull();
  });

  it('takes over a screen for a while, and stops it early', async () => {
    const { assistant, owner, screenId, show, key } = await setUp();
    const made = await ok<{ id: string }>(assistant, 'show_now', { ...show, minutes: 30 });
    expect(made).toMatchObject({ level: 'takeover', enabled: true, warnings: [] });
    const [from, to] = [Date.now() + 60_000, Date.now() + 2 * 3_600_000].map((moment) =>
      new Date(moment).toISOString(),
    );
    const program = () =>
      bodyOf<ProgramSegment[]>(
        owner.get(`/players/${screenId}/program?from=${from}&to=${to}`).expect(200),
      );
    const [now, later] = await program();
    expect(now?.playing).toMatchObject({ level: 'takeover', content: { name: 'Lunch' } });
    expect(Date.parse(now?.endsAt ?? '') - Date.now()).toBeGreaterThanOrEqual(30 * 60_000 - 1000);
    expect(Date.parse(now?.endsAt ?? '') - Date.now()).toBeLessThanOrEqual(31 * 60_000);
    expect(later?.playing?.level).not.toBe('takeover');

    await ok(assistant, 'switch_schedule', { scheduleId: made.id, enabled: false });
    expect((await program())[0]?.playing?.level).not.toBe('takeover');

    const audit = await bodyOf<Page<AuditEntry>>(owner.get('/audit-logs').expect(200));
    const trace = audit.items.filter(({ resourceId }) => resourceId === made.id);
    expect(trace).toHaveLength(2);
    expect(trace.every(({ actorApiKeyId }) => actorApiKeyId === key.id)).toBe(true);
  });

  it('plans every week', async () => {
    const { assistant, show } = await setUp();
    const weekly = { weekdays: [1, 5], until: null };
    const times = { start: '2031-01-03T11:30', end: '2031-01-03T14:00' };
    await ok(assistant, 'plan_content', { ...show, ...times, name: 'Lunch', weekly });
    expect(await ok(assistant, 'list_schedules')).toMatchObject({
      schedules: [{ name: 'Lunch', ...times, repeats: weekly, timezone: 'Europe/Brussels' }],
    });
    const wrong = { ...show, start: times.end, end: times.start, name: 'X' };
    expect((await use(assistant, 'plan_content', wrong)).isError).toBe(true);
  });

  it('changes a price and what is sold out, and nothing else of a product', async () => {
    const { assistant, owner } = await setUp();
    const { id: categoryId } = await bodyOf<{ id: string }>(
      owner.post('/catalog/categories', { name: 'Bier' }).expect(201),
    );
    const pils = {
      ...{ name: 'Pils', description: 'Van het vat', allergens: ['gluten'] },
      prices: [
        { label: '25 cl', cents: 300 },
        { label: '50 cl', cents: 550 },
      ],
    };
    const { id: productId } = await bodyOf<{ id: string }>(
      owner.post('/catalog/products', { ...pils, categoryId }).expect(201),
    );
    await ok(assistant, 'set_sold_out', { productId, soldOut: true });
    await ok(assistant, 'set_price', { productId, label: '50 cl', cents: 580 });
    const refused = await use(assistant, 'set_price', { productId, label: '33 cl', cents: 1 });
    expect(refused).toEqual({
      ...{ isError: true, text: 'This product has no such price. It has: "25 cl", "50 cl".' },
    });
    expect((await use(assistant, 'set_price', { productId, cents: -5 })).isError).toBe(true);
    const { categories } = await bodyOf<Catalog>(owner.get('/catalog').expect(200));
    expect(categories[0]?.products[0]).toMatchObject({
      ...{ ...pils, soldOut: true },
      prices: [
        { label: '25 cl', cents: 300 },
        { label: '50 cl', cents: 580 },
      ],
    });
    const waits = async () =>
      (await ok<{ unpublishedChanges: boolean }>(assistant, 'list_products', {}))
        .unpublishedChanges;
    expect(await waits()).toBe(true);
    expect(await ok(assistant, 'publish_products', {})).toMatchObject({
      published: { version: 1 },
    });
    expect(await waits()).toBe(false);
  });

  it('sends a command to a screen', async () => {
    const { assistant, screenId } = await setUp();
    await ok(assistant, 'send_command', { screenId, type: 'set_volume', volume: 40 });
    const wrong = [{ type: 'set_volume' }, { type: 'reboot', volume: 5 }, { type: 'update' }];
    for (const command of wrong) {
      expect((await use(assistant, 'send_command', { screenId, ...command })).isError).toBe(true);
    }
    const commands = await harness.db.playerCommand.findMany({ where: { playerId: screenId } });
    expect(commands).toMatchObject([{ commandType: 'set_volume', volume: 40 }]);
  });

  it('reaches nothing of another customer', async () => {
    const [{ assistant, show, screenId }, other] = [await setUp(), await setUp()];
    const mine = { ...show, minutes: 5 };
    const { id: scheduleId } = await ok<{ id: string }>(other.assistant, 'show_now', {
      ...{ ...other.show, minutes: 5 },
    });
    const attempts: [string, object][] = [
      ['get_screen_program', { screenId: other.screenId }],
      ['show_now', { ...mine, targets: other.show.targets }],
      ['show_now', { ...mine, content: other.show.content }],
      ['switch_schedule', { scheduleId, enabled: false }],
      ['send_command', { screenId: other.screenId, type: 'refresh' }],
      ['set_sold_out', { productId: randomUUID(), soldOut: true }],
      // The organisation comes from the key, so there is no place to name another one.
      ['get_organisation', { tenantId: other.tenantId }],
    ];
    for (const [name, input] of attempts) {
      expect([name, (await use(assistant, name, input)).isError]).toEqual([name, true]);
    }
    const { screens } = await ok<{ screens: object[] }>(assistant, 'list_screens');
    expect(screens).toMatchObject([{ id: screenId }]);
    expect(await ok(assistant, 'list_schedules')).toMatchObject({ schedules: [] });
    expect(await ok(other.assistant, 'list_schedules')).toMatchObject({
      schedules: [{ id: scheduleId, enabled: true }],
    });
  });

  it('gets a clear answer to nonsense, and to listening for news', async () => {
    const { key } = await setUp();
    const { status } = await bare(key.key, { hello: 'world' });
    expect(status).toBe(400);
    const listening = request(address.origin)
      .get(address.pathname)
      .set('Authorization', `Bearer ${key.key}`);
    await listening.expect(405);
  });

  it('cannot ask without end', async () => {
    const { key } = await setUp();
    const answers: number[] = [];
    for (let round = 0; round < 13; round++) {
      const some = await Promise.all(Array.from({ length: 10 }, () => bare(key.key, LIST)));
      answers.push(...some.map(({ status }) => status));
    }
    expect(answers).toContain(429);
    expect(answers.filter((status) => status === 200).length).toBeGreaterThan(100);
  });
});
