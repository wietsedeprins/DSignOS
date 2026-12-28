import { type ChildProcess, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type {
  AuditEntry,
  CommandType,
  DeviceCredential,
  ErrorEnvelope,
  Heartbeat,
  HeartbeatReply,
  Location,
  Page,
  PairingCode,
  Player,
  PlayerCommand,
  PlayerDetail,
  ScreenGroup,
} from '@dsignos/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bodyOf, type Client, Harness } from './support/harness.js';

let harness: Harness;
beforeAll(async () => {
  harness = await Harness.start();
});
afterAll(() => harness.stop());

/** A player as the API sees it: no cookies and no Origin, only its credential. */
class Device {
  private clock = Date.now();

  constructor(public credential: string) {}

  post(path: string, body?: object, credential = this.credential) {
    const call = request(harness.app.getHttpServer())
      .post(`/api/v1/players${path}`)
      .set('Authorization', `Bearer ${credential}`);
    return body ? call.send(body) : call;
  }

  /** Each heartbeat is a millisecond newer, also when two follow within the same one. */
  beat(changes: Partial<Heartbeat> = {}) {
    this.clock = Math.max(this.clock + 1, Date.now());
    return this.post('/heartbeat', {
      sentAt: new Date(this.clock).toISOString(),
      state: 'playing',
      softwareVersion: '1.0.0',
      uptimeSeconds: 60,
      diskFreeBytes: 10,
      diskTotalBytes: 20,
      temperatureC: 50,
      network: { type: 'wifi', signalPercent: 80, localIp: '192.168.1.20' },
      ...changes,
    });
  }
}

const exchange = (code: string, client = harness.client()) =>
  client.post('/players/pair', { code });

async function newOwner() {
  const tenantId = await harness.createTenant();
  return { tenantId, owner: await harness.member(tenantId, 'owner') };
}

async function newPlayer(client: Client, input: object = {}): Promise<Player> {
  return bodyOf(client.post('/players', { name: 'Toog', ...input }).expect(201));
}

async function newCode(client: Client, id: string): Promise<string> {
  const { code } = await bodyOf<PairingCode>(
    client.post(`/players/${id}/pairing-code`).expect(201),
  );
  return code;
}

async function pair(client: Client, id: string): Promise<Device> {
  const { credential, playerId } = await bodyOf<DeviceCredential>(
    exchange(await newCode(client, id)).expect(201),
  );
  expect(playerId).toBe(id);
  return new Device(credential);
}

async function paired() {
  const { owner, tenantId } = await newOwner();
  const { id } = await newPlayer(owner);
  return { owner, tenantId, id, device: await pair(owner, id) };
}

const detail = (client: Client, id: string) =>
  bodyOf<PlayerDetail>(client.get(`/players/${id}`).expect(200));

describe('pairing', () => {
  it('works once with the test player', async () => {
    const { owner } = await newOwner();
    const { id } = await newPlayer(owner);
    const code = await newCode(owner, id);
    await harness.app.listen(0, '127.0.0.1');
    const address = await harness.app.getUrl();
    const script = new URL('../../../scripts/test-player.mjs', import.meta.url).pathname;
    let output = '';
    const start = (value: string): ChildProcess => {
      const child = spawn(process.execPath, [script, value, address]);
      child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
      child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
      return child;
    };
    const child = start(code);
    try {
      await vi.waitFor(() => expect(output).toContain('Heartbeat accepted.'), { timeout: 10_000 });
      expect(await detail(owner, id)).toMatchObject({
        status: 'online',
        telemetry: { softwareVersion: 'test-player' },
      });
    } finally {
      child.kill();
    }
    const again = start(code);
    const exitCode = await new Promise((resolve) => again.on('exit', resolve));
    expect(exitCode).toBe(1);
    expect(output).toContain('Pairing failed');
  });

  it('stores neither the code nor the credential', async () => {
    const { owner } = await newOwner();
    const { id } = await newPlayer(owner);
    const code = await newCode(owner, id);
    const { credential } = await bodyOf<DeviceCredential>(exchange(code).expect(201));
    const stored = JSON.stringify([
      await harness.db.pairingCode.findMany({ where: { playerId: id } }),
      await harness.db.playerCredential.findMany({ where: { playerId: id } }),
      await harness.db.auditLog
        .findMany({ where: { resourceId: id } })
        .then((rows) => rows.map(({ metadata }) => metadata)),
    ]);
    for (const secret of [code, code.replace('-', ''), credential]) {
      expect(stored).not.toContain(secret);
    }
  });

  it('refuses a used, expired, replaced or invented code, all with the same answer', async () => {
    const { owner } = await newOwner();
    const { id } = await newPlayer(owner);
    const answers = new Set<string>();
    const refuse = async (code: string) => {
      const { error } = await bodyOf<ErrorEnvelope>(exchange(code).expect(400));
      answers.add(error.message);
    };

    const used = await newCode(owner, id);
    await exchange(used).expect(201);
    await refuse(used);

    const expired = await newCode(owner, id);
    await harness.db.pairingCode.updateMany({
      where: { playerId: id },
      data: { expiresAt: new Date(Date.now() - 1) },
    });
    await refuse(expired);

    const replaced = await newCode(owner, id);
    const current = await newCode(owner, id);
    await refuse(replaced);
    await refuse('00000-00000');
    expect(answers.size).toBe(1);
    await exchange(current).expect(201);
    await exchange('too short').expect(400);
  });

  it('lets only one of two devices use the same code', async () => {
    const { owner } = await newOwner();
    const { id } = await newPlayer(owner);
    const code = await newCode(owner, id);
    const answers = await Promise.all([exchange(code), exchange(code), exchange(code)]);
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 400, 400]);
    expect(await harness.db.playerCredential.count({ where: { playerId: id } })).toBe(1);
  });

  it('keeps the old device until the new one is paired', async () => {
    const { owner, id, device } = await paired();
    await device.beat().expect(200);
    const code = await newCode(owner, id);
    await device.beat().expect(200);
    const { credential } = await bodyOf<DeviceCredential>(exchange(code).expect(201));
    await device.beat().expect(401);
    expect(await detail(owner, id)).toMatchObject({ status: 'offline', telemetry: null });
    await new Device(credential).beat().expect(200);
  });

  it('is limited per address', async () => {
    const client = harness.client();
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 61; attempt++) {
      statuses.push((await exchange('00000-00000', client)).status);
    }
    expect(statuses.lastIndexOf(400)).toBe(59);
    expect(statuses[60]).toBe(429);
  });

  it('stops for a suspended tenant', async () => {
    const { owner, tenantId, id, device } = await paired();
    const code = await newCode(owner, id);
    await harness.db.tenant.update({ where: { id: tenantId }, data: { status: 'suspended' } });
    await exchange(code).expect(400);
    await device.beat().expect(401);
    await harness.db.tenant.update({ where: { id: tenantId }, data: { status: 'active' } });
    await device.beat().expect(200);
  });
});

describe('credential', () => {
  it('can be revoked, after which the device is out and a new code lets one in', async () => {
    const { owner, id, device } = await paired();
    await device.beat().expect(200);
    const code = await newCode(owner, id);
    await owner.delete(`/players/${id}/credential`).expect(204);
    await device.beat().expect(401);
    await device.post('/credential').expect(401);
    await exchange(code).expect(400);
    expect((await detail(owner, id)).status).toBe('revoked');
    await (await pair(owner, id)).beat().expect(200);
    expect((await detail(owner, id)).status).toBe('online');
  });

  it('can be rotated, and the old one works until the new one is used', async () => {
    const { device, id } = await paired();
    const rotate = async () =>
      (await bodyOf<DeviceCredential>(device.post('/credential').expect(201))).credential;
    const lost = await rotate();
    await device.beat().expect(200);
    const next = await rotate();
    await device.beat().expect(200);
    // The first answer never arrived. Asking again makes that credential worthless.
    await device.post('/commands/x/ack', {}, lost).expect(401);

    const old = device.credential;
    device.credential = next;
    await device.beat().expect(200);
    await device.post('/credential', undefined, old).expect(401);
    const active = await harness.db.playerCredential.count({
      where: { playerId: id, revokedAt: null },
    });
    expect(active).toBe(1);
  });

  it('is due for rotation after 30 days', async () => {
    const { device, id } = await paired();
    const first = await bodyOf<HeartbeatReply>(device.beat().expect(200));
    expect(first).toEqual({ heartbeatSeconds: 30, rotateCredential: false, commands: [] });
    await harness.db.playerCredential.updateMany({
      where: { playerId: id },
      data: { createdAt: new Date(Date.now() - 31 * 24 * 3600_000) },
    });
    const later = await bodyOf<HeartbeatReply>(device.beat().expect(200));
    expect(later.rotateCredential).toBe(true);
  });

  it('opens nothing for people, and a login opens nothing for players', async () => {
    const { owner, tenantId, device } = await paired();
    await owner.post('/players/heartbeat', {}).expect(401);
    await owner.post('/players/credential').expect(401);
    await request(harness.app.getHttpServer())
      .get('/api/v1/players')
      .set('Authorization', `Bearer ${device.credential}`)
      .set('X-Tenant-Id', tenantId)
      .expect(401);
    await device.beat().expect(200);
    await device.post('/heartbeat', {}, 'invented').expect(401);
  });
});

describe('heartbeat', () => {
  it('shows measurements, and online or offline', async () => {
    const { owner, id, device } = await paired();
    expect((await detail(owner, id)).status).toBe('offline');
    await device.beat().expect(200);
    const player = await detail(owner, id);
    expect(player).toMatchObject({
      status: 'online',
      telemetry: {
        state: 'playing',
        softwareVersion: '1.0.0',
        uptimeSeconds: 60,
        temperatureC: 50,
        network: { type: 'wifi', signalPercent: 80, localIp: '192.168.1.20' },
      },
    });
    expect(player.telemetry).not.toHaveProperty('sentAt');
    await harness.db.player.update({
      where: { id },
      data: { lastSeenAt: new Date(Date.now() - 91_000) },
    });
    const { items } = await bodyOf<Page<Player>>(owner.get('/players').expect(200));
    expect(items.map(({ status }) => status)).toEqual(['offline']);
  });

  it('refuses a replay, an older one and a clock that is far off', async () => {
    const { device } = await paired();
    const sentAt = new Date().toISOString();
    await device.beat({ sentAt }).expect(200);
    await device.beat({ sentAt }).expect(409);
    await device.beat({ sentAt: new Date(Date.now() - 60_000).toISOString() }).expect(409);
    const future = await device.beat({ sentAt: '2040-01-01T00:00:00Z' }).expect(409);
    // What a player needs to correct its clock.
    expect(Math.abs(Date.parse(String(future.headers.date)) - Date.now())).toBeLessThan(5_000);
    await device.beat().expect(200);
  });

  it('validates its input, but ignores fields of a newer player', async () => {
    const { device } = await paired();
    await device.beat({ diskFreeBytes: -1 }).expect(400);
    await device.beat({ sentAt: 'today' }).expect(400);
    await device.beat({ somethingNew: true } as object).expect(200);
  });
});

describe('commands', () => {
  const order = (client: Client, id: string, type: CommandType) =>
    client.post(`/players/${id}/commands`, { type });
  const commandsFor = async (device: Device) =>
    (await bodyOf<HeartbeatReply>(device.beat().expect(200))).commands;

  it('reach the player until it answers, and the answer counts once', async () => {
    const { owner, id, device } = await paired();
    const reboot = await bodyOf<PlayerCommand>(order(owner, id, 'reboot').expect(201));
    expect(reboot.status).toBe('queued');
    await order(owner, id, 'reboot').expect(409);
    const shot = await bodyOf<PlayerCommand>(order(owner, id, 'screenshot').expect(201));
    await device.post(`/commands/${reboot.id}/ack`, { result: 'done' }).expect(409);

    const both = [
      { id: reboot.id, type: 'reboot' },
      { id: shot.id, type: 'screenshot' },
    ];
    expect(await commandsFor(device)).toEqual(both);
    expect(await commandsFor(device)).toEqual(both);
    await device.post(`/commands/${reboot.id}/ack`, { result: 'done' }).expect(204);
    await device.post(`/commands/${reboot.id}/ack`, { result: 'done' }).expect(204);
    await device.post(`/commands/${reboot.id}/ack`, { result: 'failed' }).expect(409);
    await device
      .post(`/commands/${shot.id}/ack`, { result: 'failed', error: 'No screen' })
      .expect(204);
    expect(await commandsFor(device)).toEqual([]);

    const { commands } = await detail(owner, id);
    expect(commands).toMatchObject([
      { type: 'screenshot', status: 'failed', error: 'No screen' },
      { type: 'reboot', status: 'done', error: null },
    ]);
    await order(owner, id, 'reboot').expect(201);
    const finished = await harness.db.auditLog.count({
      where: { resourceId: id, action: 'player.command_finished' },
    });
    expect(finished).toBe(2);
  });

  it('expire, so an old restart does not happen later', async () => {
    const { owner, id, device } = await paired();
    await order(owner, id, 'reboot').expect(201);
    await harness.db.playerCommand.updateMany({
      where: { playerId: id },
      data: { expiresAt: new Date(Date.now() - 1) },
    });
    expect(await commandsFor(device)).toEqual([]);
    expect((await detail(owner, id)).commands[0]?.status).toBe('expired');
    await order(owner, id, 'reboot').expect(201);
  });

  it('need a paired player, a known type, and stay with their own device', async () => {
    const { owner, id, device } = await paired();
    const unpaired = await newPlayer(owner);
    await order(owner, unpaired.id, 'reboot').expect(409);
    await order(owner, id, 'format' as CommandType).expect(400);

    const command = await bodyOf<PlayerCommand>(order(owner, id, 'refresh').expect(201));
    await commandsFor(device);
    const other = await pair(owner, unpaired.id);
    await other.post(`/commands/${command.id}/ack`, { result: 'done' }).expect(404);
    const replacement = await pair(owner, id);
    expect(await commandsFor(replacement)).toEqual([]);
  });

  it('are queued once when two people ask at the same moment', async () => {
    const { owner, id } = await paired();
    const answers = await Promise.all([order(owner, id, 'reboot'), order(owner, id, 'reboot')]);
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
  });
});

describe('players and groups', () => {
  it('take the timezone of their location, and block deleting it', async () => {
    const { owner } = await newOwner();
    const location = await bodyOf<Location>(
      owner.post('/locations', { name: 'Porto', timezone: 'Europe/Lisbon' }).expect(201),
    );
    const group = await bodyOf<ScreenGroup>(
      owner.post('/screen-groups', { name: 'Etalage' }).expect(201),
    );
    await owner.post('/screen-groups', { name: 'Etalage' }).expect(409);
    const player = await newPlayer(owner, { locationId: location.id, screenGroupId: group.id });
    expect(player).toMatchObject({
      status: 'unpaired',
      timezone: 'Europe/Lisbon',
      location: { id: location.id, name: 'Porto' },
      screenGroup: { id: group.id, name: 'Etalage' },
    });
    const groups = await bodyOf<Page<ScreenGroup>>(owner.get('/screen-groups').expect(200));
    expect(groups.items).toMatchObject([{ name: 'Etalage', playerCount: 1 }]);

    await owner.delete(`/locations/${location.id}`).expect(409);
    await owner.get(`/locations/${location.id}`).expect(200);
    await owner.patch(`/screen-groups/${group.id}`, { name: 'Raam' }).expect(200);
    await owner.delete(`/screen-groups/${group.id}`).expect(204);
    const moved = await bodyOf<Player>(
      owner.patch(`/players/${player.id}`, { locationId: null }).expect(200),
    );
    expect(moved).toMatchObject({
      name: 'Toog',
      location: null,
      screenGroup: null,
      timezone: 'Europe/Brussels',
    });
    await owner.delete(`/locations/${location.id}`).expect(204);
  });

  it('are deleted together with the access of their device', async () => {
    const { owner, id, device } = await paired();
    await owner.delete(`/players/${id}`).expect(204);
    await owner.get(`/players/${id}`).expect(404);
    await device.beat().expect(401);
  });

  it('leave an audit trail that names the person or the player', async () => {
    const { owner, id, device } = await paired();
    await device.post('/credential').expect(201);
    await owner.delete(`/players/${id}/credential`).expect(204);
    const { items } = await bodyOf<Page<AuditEntry>>(owner.get('/audit-logs').expect(200));
    const user = { actorUserId: owner.account.id, actorPlayerId: null };
    const player = { actorUserId: null, actorPlayerId: id };
    expect(items.reverse()).toMatchObject([
      { action: 'player.created', ...user },
      { action: 'player.pairing_code_created', ...user },
      { action: 'player.paired', ...player },
      { action: 'player.credential_rotated', ...player },
      { action: 'player.access_revoked', ...user },
    ]);
  });
});

describe('access', () => {
  it('keeps players and groups of another tenant hidden and untouched', async () => {
    const { owner: ownerA, tenantId: tenantA } = await newOwner();
    const { owner: ownerB, tenantId: tenantB, id, device } = await paired();
    const location = await bodyOf<Location>(
      ownerB.post('/locations', { name: 'Van B' }).expect(201),
    );
    const group = await bodyOf<ScreenGroup>(
      ownerB.post('/screen-groups', { name: 'Van B' }).expect(201),
    );
    const attempts = (client: Client) => [
      client.get(`/players/${id}`),
      client.patch(`/players/${id}`, { name: 'Taken' }),
      client.delete(`/players/${id}`),
      client.post(`/players/${id}/pairing-code`),
      client.delete(`/players/${id}/credential`),
      client.post(`/players/${id}/commands`, { type: 'reboot' }),
      client.patch(`/screen-groups/${group.id}`, { name: 'Taken' }),
      client.delete(`/screen-groups/${group.id}`),
    ];
    for (const attempt of attempts(ownerA)) await attempt.expect(404);
    const intruder = ownerA.inTenant(tenantB);
    for (const attempt of attempts(intruder)) await attempt.expect(403);
    await intruder.get('/players').expect(403);
    await intruder.post('/players', { name: 'X' }).expect(403);
    await intruder.get('/screen-groups').expect(403);
    await intruder.post('/screen-groups', { name: 'X' }).expect(403);

    // Nor can a player be put in a location or group of another tenant.
    const own = await newPlayer(ownerA);
    for (const place of [{ locationId: location.id }, { screenGroupId: group.id }]) {
      await ownerA.post('/players', { name: 'X', ...place }).expect(400);
      await ownerA.patch(`/players/${own.id}`, place).expect(400);
    }
    await expect(
      harness.db.player.create({ data: { tenantId: tenantA, name: 'X', locationId: location.id } }),
    ).rejects.toThrow();
    await ownerA.post('/players', { name: 'X', tenantId: tenantB }).expect(400);

    for (const path of ['/players', '/screen-groups']) {
      const { text } = await ownerA.get(path).expect(200);
      expect(text).not.toContain(id);
      expect(text).not.toContain(group.id);
    }
    await device.beat().expect(200);
    expect(await detail(ownerB, id)).toMatchObject({ name: 'Toog', commands: [] });
  });

  it.each([
    ['owner', [200, 200, 201, 201]],
    ['admin', [200, 200, 201, 201]],
    ['editor', [200, 200, 403, 403]],
    ['viewer', [200, 200, 403, 403]],
    ['advertiser', [403, 403, 403, 403]],
  ] as const)('gives %s exactly its permissions', async (role, expected) => {
    const { tenantId, id } = await paired();
    const client = await harness.member(tenantId, role);
    const answers = [
      await client.get('/players'),
      await client.get(`/players/${id}`),
      await client.post(`/players/${id}/pairing-code`),
      await client.post(`/players/${id}/commands`, { type: 'reboot' }),
    ];
    expect(answers.map(({ status }) => status)).toEqual(expected);
  });

  it('answers alike for a player that does not exist', async () => {
    const { owner } = await newOwner();
    const { id } = await paired();
    const message = async (target: string) =>
      (await bodyOf<ErrorEnvelope>(owner.get(`/players/${target}`).expect(404))).error.message;
    expect(await message(id)).toBe(await message(randomUUID()));
  });
});
