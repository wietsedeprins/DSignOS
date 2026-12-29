import { createHash, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AppData, PlaybackEvent } from '@dsignos/contracts';
import { canonicalJson, type Json, type Manifest, ManifestSigner } from '@dsignos/player-protocol';

export interface File {
  mediaId: string;
  sha256: string;
  bytes: Buffer;
}

export function file(text: string, size = 1_000): File {
  const bytes = Buffer.alloc(size, text);
  return { mediaId: randomUUID(), bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
}

const CREATED = '2026-01-01T00:00:00.000Z';

/** Does what the DSignOS API and the storage do for one player, and fails on request. */
export class FakeCloud {
  readonly signer = new ManifestSigner('a secret for tests');
  playerId: string = randomUUID();
  credentials = new Set<string>();
  /** Shown on the screen, waiting until somebody enters the code. */
  offers: { code: string; credential: string }[] = [];
  manifest: Manifest | null = null;
  files = new Map<string, Buffer>();
  events = new Map<string, PlaybackEvent>();
  refusedEvents = new Set<string>();
  commands: { id: string; type: string; volume?: number }[] = [];
  screenshots = new Map<string, string>();
  /** Answers a screenshot with this status. */
  screenshotStatus = 204;
  acknowledged: { id: string; result: string }[] = [];
  heartbeats: { sentAt: string; state: string; manifestVersion?: number | null }[] = [];
  /** What was fetched for apps, and when. */
  appData: {
    apps: Record<string, AppData>;
    more?: Record<string, { [key: string]: Json }>;
    issuedAt: string;
  } | null = null;
  appDataQuestions: (string | null)[] = [];
  timeQuestions = 0;
  downloads: { sha256: string; range: string | undefined }[] = [];
  rotate = false;
  clockOffset = 0;
  /** Takes over the answer to a download. */
  onDownload: ((response: ServerResponse, bytes: Buffer) => void) | null = null;
  /** Changes the signed manifest on its way. */
  tamper = (payload: string) => payload;

  tamperFeeds = (payload: string) => payload;

  address = '';
  private server: Server | undefined;
  private port = 0;

  async start(): Promise<void> {
    this.server = createServer((request, response) => {
      this.answer(request, response).catch(() => response.destroy());
    });
    await new Promise<void>((resolve) => this.server?.listen(this.port, '127.0.0.1', resolve));
    // The same address after an interruption.
    this.port = (this.server.address() as AddressInfo).port;
    this.address = `http://127.0.0.1:${this.port}`;
  }

  /** As when the internet connection fails. */
  async stop(): Promise<void> {
    const { server } = this;
    this.server = undefined;
    if (!server) return;
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }

  enterCode(): void {
    for (const { credential } of this.offers.splice(0)) this.credentials.add(credential);
  }

  /** Plans one playlist with these files, ten seconds each. */
  publish(files: File[], changes: Partial<Manifest> = {}): Manifest {
    const id = randomUUID();
    for (const { sha256, bytes } of files) this.files.set(sha256, bytes);
    const items = files.map(({ mediaId, sha256, bytes }) => ({
      ...{ mediaId, sha256, sizeBytes: bytes.length, mimeType: 'image/png' as const },
      ...{ width: 10, height: 10, durationMs: 10_000 },
    }));
    this.manifest = {
      ...{ schemaVersion: 1, playerId: this.playerId, timezone: 'Europe/Brussels' },
      ...{ version: (this.manifest?.version ?? 0) + 1, issuedAt: CREATED },
      program: [
        {
          ...{ id: randomUUID(), level: 'fallback', priority: 1, createdAt: CREATED },
          ...{ rule: null, content: { type: 'playlist', id } },
        },
      ],
      playlists: { [id]: { schemaVersion: 1, items } },
      layouts: {},
      ...changes,
    };
    return this.manifest;
  }

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? '/', this.address);
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString();
    const isPicture = request.headers['content-type'] === 'image/jpeg';
    const body = (text && !isPicture ? JSON.parse(text) : {}) as Record<string, unknown>;
    const now = Date.now() + this.clockOffset;
    const send = (status: number, value?: object) => {
      response.writeHead(status, { Date: new Date(now).toUTCString() });
      response.end(value && JSON.stringify(value));
    };

    if (url.pathname.startsWith('/files/')) return this.sendFile(request, response, url.pathname);
    const path = url.pathname.replace('/api/v1/players', '');
    if (path === '/pairing-codes') {
      const offer = { code: `CODE-${this.offers.length + 1}`, credential: randomUUID() };
      this.offers.push(offer);
      return send(201, { ...offer, expiresInSeconds: 900, manifestKey: this.signer.publicKey });
    }
    const credential = request.headers.authorization?.replace('Bearer ', '') ?? '';
    if (!this.credentials.has(credential)) return send(401);

    if (path === '/heartbeat') {
      const beat = body as { sentAt: string; state: string };
      const previous = Date.parse(this.heartbeats.at(-1)?.sentAt ?? CREATED);
      const sentAt = Date.parse(beat.sentAt);
      if (Math.abs(sentAt - now) > 300_000 || sentAt <= previous) return send(409);
      this.heartbeats.push(beat);
      return send(200, {
        ...{ playerId: this.playerId, heartbeatSeconds: 30, commands: this.commands },
        rotateCredential: this.rotate,
      });
    }
    if (path === '/credential') {
      const next = randomUUID();
      this.credentials.add(next);
      return send(201, { credential: next });
    }
    if (path.endsWith('/screenshot')) {
      if (this.screenshotStatus === 204) this.screenshots.set(path.split('/')[2] ?? '', text);
      return send(this.screenshotStatus);
    }
    if (path.endsWith('/ack')) {
      const id = path.split('/')[2] ?? '';
      this.acknowledged.push({ id, result: String(body.result) });
      this.commands = this.commands.filter((command) => command.id !== id);
      return send(204);
    }
    if (path === '/events/playback') {
      if (!request.headers['idempotency-key']) return send(400);
      const events = body.events as PlaybackEvent[];
      if (events.some(({ eventId }) => this.refusedEvents.has(eventId))) return send(400);
      for (const event of events) this.events.set(event.eventId, event);
      return send(200, { stored: events.length });
    }
    if (path === '/manifest') {
      const { manifest } = this;
      if (!manifest || Number(url.searchParams.get('have')) === manifest.version) {
        return send(200, { manifest: null });
      }
      const { payload, signature } = this.signer.sign(canonicalJson(manifest));
      const downloads = Object.fromEntries(
        [...this.files.keys()].map((sha256) => [sha256, `${this.address}/files/${sha256}`]),
      );
      return send(200, { manifest: { payload: this.tamper(payload), signature, downloads } });
    }
    if (path === '/time') {
      this.timeQuestions++;
      return send(200, { now });
    }
    if (path === '/app-data') {
      const have = url.searchParams.get('have');
      this.appDataQuestions.push(have);
      const { issuedAt, ...data } = this.appData ?? { apps: {}, issuedAt: CREATED };
      const digest = createHash('sha256').update(canonicalJson(data)).digest('hex');
      if (have === digest) return send(200, { feeds: null });
      const feeds = { playerId: this.playerId, issuedAt, digest, ...data };
      const { payload, signature } = this.signer.signFeeds(canonicalJson(feeds));
      return send(200, { feeds: { payload: this.tamperFeeds(payload), signature } });
    }
    send(404);
  }

  private sendFile(request: IncomingMessage, response: ServerResponse, pathname: string): void {
    const sha256 = pathname.replace('/files/', '');
    const { range } = request.headers;
    this.downloads.push({ sha256, range });
    const bytes = this.files.get(sha256) ?? Buffer.alloc(0);
    if (this.onDownload) return this.onDownload(response, bytes);
    const start = Number(/^bytes=(\d+)-$/.exec(range ?? '')?.[1] ?? 0);
    response.writeHead(range ? 206 : 200, { 'Content-Length': bytes.length - start });
    response.end(bytes.subarray(start));
  }
}
