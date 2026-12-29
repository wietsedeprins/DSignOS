import { randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import type {
  AuditEntry,
  ErrorEnvelope,
  Media,
  MediaDetail,
  MediaUpload,
  Page,
} from '@dsignos/contracts';
import { mediaKey, MediaQueue, MediaStorage, uploadKey } from '@dsignos/server-kit';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { bodyOf, type Client, Harness } from './support/harness.js';

// The worker does not run here: its own tests cover what happens to a file after the upload.
let harness: Harness;
let storage: MediaStorage;
let queue: MediaQueue;
beforeAll(async () => {
  harness = await Harness.start();
  storage = harness.app.get(MediaStorage);
  queue = harness.app.get(MediaQueue);
});
afterAll(() => harness.stop());

const FILE = Buffer.from('the contents do not matter here');
const INPUT = { name: 'Menu', mimeType: 'image/png', sizeBytes: FILE.length };

async function newOwner() {
  const tenantId = await harness.createTenant();
  return { tenantId, owner: await harness.member(tenantId, 'owner') };
}

const begin = (client: Client, input: object = {}) =>
  bodyOf<MediaUpload>(client.post('/media', { ...INPUT, ...input }).expect(201));

const send = ({ upload }: MediaUpload, body: Buffer | string = FILE, headers = upload.headers) =>
  fetch(upload.url, { method: upload.method, headers, body: new Uint8Array(Buffer.from(body)) });

async function uploaded(client: Client): Promise<string> {
  const started = await begin(client);
  expect((await send(started)).status).toBe(200);
  await client.post(`/media/${started.media.id}/complete`).expect(202);
  return started.media.id;
}

/** Media as the worker leaves it. */
async function ready(tenantId: string, data: object = {}): Promise<string> {
  const id = randomUUID();
  const [size, sha256] = [{ width: 10, height: 10 }, id.replaceAll('-', '').repeat(2)];
  const file = { sizeBytes: FILE.length, sha256, ...size };
  const ref = { tenantId, assetId: id };
  await harness.db.mediaAsset.create({
    data: {
      ...{ id, tenantId, name: 'Menu', mimeType: 'image/png', status: 'ready' },
      ...file,
      ...data,
    },
  });
  for (const kind of ['original', 'thumbnail'] as const) {
    const objectKey = mediaKey(ref, kind);
    await storage.uploadBytes(objectKey, FILE, 'image/png');
    await harness.db.mediaFile.create({
      data: { tenantId, assetId: id, kind, objectKey, mimeType: 'image/png', ...file },
    });
  }
  return id;
}

const list = async (client: Client, query = '') =>
  (await bodyOf<Page<Media>>(client.get(`/media${query}`).expect(200))).items;

const names = async (client: Client, query: string) =>
  (await list(client, query)).map(({ name }) => name).sort();

describe('uploading', () => {
  it('goes straight to storage, and then to the worker', async () => {
    const { tenantId, owner } = await newOwner();
    const started = await begin(owner);
    const { id } = started.media;
    expect(started.media).toMatchObject({ status: 'uploading', kind: 'image', thumbnailUrl: null });
    expect(new URL(started.upload.url).pathname).toContain(`/uploads/${tenantId}/${id}`);
    expect(await list(owner)).toEqual([]);

    expect((await send(started)).status).toBe(200);
    const done = await bodyOf<Media>(owner.post(`/media/${id}/complete`).expect(202));
    expect(done.status).toBe('processing');
    expect((await list(owner)).map((media) => media.id)).toEqual([id]);
    const job = await queue.queue.getJob(id);
    expect(job).toMatchObject({ name: 'process', data: { tenantId, assetId: id } });

    // A browser that missed the answer asks again.
    await owner.post(`/media/${id}/complete`).expect(202);
    const audit = await bodyOf<Page<AuditEntry>>(owner.get('/audit-logs').expect(200));
    const entries = audit.items.filter((entry) => entry.resourceId === id);
    expect(entries.map(({ action }) => action)).toEqual(['media.uploaded']);
  });

  it('is refused by storage for another size, type or address', async () => {
    const { owner } = await newOwner();
    const started = await begin(owner);
    expect((await send(started, `${FILE.toString()}!`)).status).toBe(403);
    expect((await send(started, FILE.subarray(1))).status).toBe(403);
    expect((await send(started, FILE, { 'Content-Type': 'text/html' })).status).toBe(403);
    const other = new URL(started.upload.url);
    other.pathname = other.pathname.replace(started.media.id, randomUUID());
    const elsewhere = { ...started, upload: { ...started.upload, url: other.href } };
    expect((await send(elsewhere)).status).toBe(403);
    await owner.post(`/media/${started.media.id}/complete`).expect(409);
  });

  it('that is interrupted leaves nothing behind, and can be done again', async () => {
    const { tenantId, owner } = await newOwner();
    const started = await begin(owner, { sizeBytes: 1_000_000 });
    await new Promise<void>((resolve) => {
      const { url, headers } = started.upload;
      const call = httpRequest(url, {
        method: 'PUT',
        headers: { ...headers, 'Content-Length': 1_000_000 },
      });
      call.on('error', () => undefined);
      call.on('close', resolve);
      call.write(Buffer.alloc(100_000), () => call.destroy());
    });
    const { id } = started.media;
    await owner.post(`/media/${id}/complete`).expect(409);
    expect(await storage.sizeOf(uploadKey({ tenantId, assetId: id }))).toBeNull();
    expect((await send(started, Buffer.alloc(1_000_000))).status).toBe(200);
    await owner.post(`/media/${id}/complete`).expect(202);
  });

  it.each([
    ['an unknown type', { mimeType: 'image/heic' }],
    ['an image over 25 MB', { sizeBytes: 25 * 1024 * 1024 + 1 }],
    ['a video over 1 GB', { mimeType: 'video/mp4', sizeBytes: 1024 ** 3 + 1 }],
    ['an empty file', { sizeBytes: 0 }],
    ['a missing name', { name: ' ' }],
    ['a tenant in the body', { tenantId: randomUUID() }],
  ])('refuses %s', async (_name, input) => {
    const { owner } = await newOwner();
    await owner.post('/media', { ...INPUT, ...input }).expect(400);
  });

  it('is limited per tenant', async () => {
    const { owner } = await newOwner();
    // In groups. All at once, some wait too long for a database connection and are never counted.
    for (let sent = 0; sent < 500; sent += 20) {
      await Promise.all(Array.from({ length: 20 }, () => owner.post('/media', INPUT).expect(201)));
    }
    await owner.post('/media', INPUT).expect(429);
  });

  it('is not lost when the queue is down', async () => {
    const { owner } = await newOwner();
    const started = await begin(owner);
    await send(started);
    vi.spyOn(queue, 'process').mockRejectedValueOnce(new Error('Redis is not connected'));
    const media = await bodyOf<Media>(
      owner.post(`/media/${started.media.id}/complete`).expect(202),
    );
    expect(media.status).toBe('processing');
  });
});

describe('downloading', () => {
  it('needs a signed address', async () => {
    const { tenantId, owner } = await newOwner();
    const id = await ready(tenantId, { name: `Menü "50%" 'nu'` });
    const media = await bodyOf<MediaDetail>(owner.get(`/media/${id}`).expect(200));
    for (const url of [media.thumbnailUrl, media.previewUrl, media.downloadUrl]) {
      const response = await fetch(url ?? '');
      expect(response.status).toBe(200);
      expect(Buffer.from(await response.arrayBuffer()).equals(FILE)).toBe(true);
      const unsigned = new URL(url ?? '');
      unsigned.search = '';
      expect((await fetch(unsigned)).status).toBe(403);
    }
    const { headers } = await fetch(media.downloadUrl ?? '');
    expect(headers.get('content-disposition')).toBe(
      `attachment; filename*=UTF-8''Men%C3%BC%20%2250%25%22%20%27nu%27.png`,
    );
  });
});

describe('managing', () => {
  it('finds media by name, tag, kind and archive', async () => {
    const { tenantId, owner } = await newOwner();
    await ready(tenantId, { name: 'Lunch 50% korting', tags: ['lunch', 'actie'] });
    await ready(tenantId, { name: 'Diner 500 gram', tags: ['diner'] });
    await ready(tenantId, { name: 'Zomerfilm', mimeType: 'video/mp4', durationMs: 10 });
    const old = await ready(tenantId, { name: 'Kerst', tags: ['oud'] });
    await owner.patch(`/media/${old}`, { archived: true }).expect(200);

    expect(await names(owner, '')).toEqual(['Diner 500 gram', 'Lunch 50% korting', 'Zomerfilm']);
    expect(await names(owner, '?search=LUNCH')).toEqual(['Lunch 50% korting']);
    expect(await names(owner, `?search=${encodeURIComponent('50%')}`)).toEqual([
      'Lunch 50% korting',
    ]);
    expect(await names(owner, '?search=_')).toEqual([]);
    expect(await names(owner, '?tag=Diner')).toEqual(['Diner 500 gram']);
    expect(await names(owner, '?kind=video')).toEqual(['Zomerfilm']);
    expect(await names(owner, '?archived=true')).toEqual(['Kerst']);
    const tags = await bodyOf<string[]>(owner.get('/media/tags').expect(200));
    expect(tags).toEqual(['actie', 'diner', 'lunch', 'oud']);

    await owner.patch(`/media/${old}`, { archived: false }).expect(200);
    expect(await names(owner, '?search=kerst')).toEqual(['Kerst']);
  });

  it('lists the newest first, page by page', async () => {
    const { owner } = await newOwner();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.unshift(await uploaded(owner));
    const first = await bodyOf<Page<Media>>(owner.get('/media?limit=2').expect(200));
    const second = await bodyOf<Page<Media>>(
      owner.get(`/media?limit=2&cursor=${first.nextCursor}`).expect(200),
    );
    expect([...first.items, ...second.items].map(({ id }) => id)).toEqual(ids);
    expect(second.nextCursor).toBeNull();
  });

  it('changes the name and tidies the tags', async () => {
    const { tenantId, owner } = await newOwner();
    const id = await ready(tenantId);
    const tags = [' Lunch', 'lunch', 'ACTIE '];
    const media = await bodyOf<Media>(owner.patch(`/media/${id}`, { name: 'Kaart', tags }));
    expect(media).toMatchObject({ name: 'Kaart', tags: ['actie', 'lunch'] });
    await owner.patch(`/media/${id}`, { status: 'ready' }).expect(400);
    await owner.patch(`/media/${id}`, { tags: [''] }).expect(400);
  });

  it('deletes at once for the user, and leaves the files to the worker', async () => {
    const { tenantId, owner } = await newOwner();
    const id = await ready(tenantId);
    await owner.delete(`/media/${id}`).expect(204);
    await owner.get(`/media/${id}`).expect(404);
    await owner.patch(`/media/${id}`, { name: 'X' }).expect(404);
    await owner.post(`/media/${id}/complete`).expect(404);
    await owner.delete(`/media/${id}`).expect(404);
    expect(await list(owner)).toEqual([]);
    const job = await queue.queue.getJob(`purge-${id}`);
    expect(job).toMatchObject({ name: 'purge', data: { tenantId, assetId: id } });
  });

  it('tries again only what failed', async () => {
    const { owner } = await newOwner();
    const id = await uploaded(owner);
    await owner.post(`/media/${id}/retry`).expect(409);
    await harness.db.mediaAsset.update({ where: { id }, data: { status: 'failed' } });
    const media = await bodyOf<Media>(owner.post(`/media/${id}/retry`).expect(202));
    expect(media.status).toBe('processing');
    expect(await queue.stateOf(id)).toBe('open');
  });
});

describe('access', () => {
  it('stops at the border of a tenant', async () => {
    const [a, b] = [await newOwner(), await newOwner()];
    const id = await ready(b.tenantId, { name: 'Geheim', tags: ['geheim'] });
    const waiting = await begin(b.owner);
    await send(waiting);

    const calls = (client: Client, target: string) => [
      client.get(`/media/${target}`),
      client.patch(`/media/${target}`, { name: 'Taken' }),
      client.post(`/media/${target}/complete`),
      client.post(`/media/${target}/retry`),
      client.delete(`/media/${target}`),
    ];
    // With the own tenant selected, media of the other tenant does not exist.
    for (const target of [id, waiting.media.id]) {
      for (const call of calls(a.owner, target)) await call.expect(404);
    }
    for (const path of ['/media', '/media?search=geheim', '/media?tag=geheim', '/media/tags']) {
      const { text } = await a.owner.get(path).expect(200);
      expect(text).not.toMatch(/geheim/i);
      expect(text).not.toContain(id);
    }
    // Selecting the other tenant is refused everywhere.
    const intruder = a.owner.inTenant(b.tenantId);
    for (const call of calls(intruder, id)) await call.expect(403);
    await intruder.get('/media').expect(403);
    await intruder.get('/media/tags').expect(403);
    await intruder.post('/media', INPUT).expect(403);

    const after = await bodyOf<MediaDetail>(b.owner.get(`/media/${id}`).expect(200));
    expect(after).toMatchObject({ name: 'Geheim', status: 'ready' });
    const other = await harness.db.mediaAsset.findUnique({ where: { id: waiting.media.id } });
    expect(other?.status).toBe('uploading');
  });

  it.each([
    ['owner', 200, 201, 200],
    ['admin', 200, 201, 200],
    ['editor', 200, 201, 200],
    ['viewer', 200, 403, 403],
    ['advertiser', 403, 403, 403],
  ] as const)('of %s matches the role', async (role, read, create, change) => {
    const tenantId = await harness.createTenant();
    const client = await harness.member(tenantId, role);
    const id = await ready(tenantId);
    await client.get('/media').expect(read);
    await client.get('/media/tags').expect(read);
    await client.get(`/media/${id}`).expect(read);
    await client.post('/media', INPUT).expect(create);
    await client.patch(`/media/${id}`, { name: 'X' }).expect(change);
    const refused = change === 403;
    await client.post(`/media/${id}/complete`).expect(refused ? 403 : 202);
    await client.post(`/media/${id}/retry`).expect(refused ? 403 : 409);
    await client.delete(`/media/${id}`).expect(refused ? 403 : 204);
  });

  it('needs a login', async () => {
    const tenantId = await harness.createTenant();
    const { error } = await bodyOf<ErrorEnvelope>(
      harness.client().inTenant(tenantId).get('/media').expect(401),
    );
    expect(error.code).toBe('UNAUTHORIZED');
  });
});
