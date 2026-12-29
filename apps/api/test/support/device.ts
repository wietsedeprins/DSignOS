import type { Heartbeat, PairingOffer, Player, PlayerDetail } from '@dsignos/contracts';
import request from 'supertest';
import { bodyOf, type Client, type Harness } from './harness.js';

/** A player as the API sees it: no cookies and no Origin, only its credential. */
export class Device {
  private clock = Date.now();

  constructor(
    private readonly harness: Harness,
    public credential: string,
  ) {}

  call(method: 'get' | 'post' | 'put', path: string, credential = this.credential) {
    return request(this.harness.app.getHttpServer())
      [method](`/api/v1/players${path}`)
      .set('Authorization', `Bearer ${credential}`);
  }

  post(path: string, body?: object, credential = this.credential) {
    const call = this.call('post', path, credential);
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

export const offerFor = (harness: Harness, client = harness.client()) =>
  bodyOf<PairingOffer>(client.post('/players/pairing-codes').expect(201));

export const enter = (client: Client, id: string, code: string) =>
  client.post(`/players/${id}/pair`, { code });

export async function createOwner(harness: Harness) {
  const tenantId = await harness.createTenant();
  return { tenantId, owner: await harness.member(tenantId, 'owner') };
}

export async function newPlayer(client: Client, input: object = {}): Promise<Player> {
  return bodyOf(client.post('/players', { name: 'Toog', ...input }).expect(201));
}

export async function pairDevice(harness: Harness, client: Client, id: string): Promise<Device> {
  const { code, credential } = await offerFor(harness);
  await enter(client, id, code).expect(200);
  return new Device(harness, credential);
}

export async function pairedPlayer(harness: Harness) {
  const { owner, tenantId } = await createOwner(harness);
  const { id } = await newPlayer(owner);
  return { owner, tenantId, id, device: await pairDevice(harness, owner, id) };
}

export const detail = (client: Client, id: string) =>
  bodyOf<PlayerDetail>(client.get(`/players/${id}`).expect(200));
