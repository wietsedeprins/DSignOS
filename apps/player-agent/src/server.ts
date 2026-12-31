import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import {
  type ContentRef,
  contentRefSchema,
  MAX_SCREENSHOT_BYTES,
  type PlaybackEvent,
  playbackEventSchema,
  type TvState,
  tvStateSchema,
} from '@dsignos/contracts';
import type {
  AdOffer,
  AdRequest,
  OpenedContent,
  Pulse,
  ScreenState,
  TvOrder,
} from '@dsignos/player-protocol';
import { z } from 'zod';

const MAX_BODY = 64 * 1024;
const PING_EVERY = 15_000;
const SCREENSHOT_TIME = 10_000;

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    // Web pages, streams and radio come from the internet over https. Our own code never does.
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self' blob: https:; font-src 'self'; connect-src 'self' https:; frame-src https:; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

const pulseSchema = z.object({
  playing: z.boolean(),
  frames: z.object({ total: z.number().min(0), dropped: z.number().min(0) }),
}) satisfies z.ZodType<Pulse>;

const adRequestSchema = z.object({
  placementId: z.uuid(),
  key: z.string(),
  zone: z.number().int().min(0),
}) satisfies z.ZodType<AdRequest>;

const tvAnswerSchema = tvStateSchema.pick({ answer: true });

export interface ScreenHost {
  state: () => ScreenState;
  /** The type of a file that a manifest holds, and where it is. Null for anything else. */
  media: (sha256: string) => { file: string; mimeType: string } | null;
  pulse: (pulse: Pulse) => void;
  /** Milliseconds since the page was last heard, or null when it never was. */
  silence: () => number | null;
  played: (event: PlaybackEvent) => void;
  /** What a touch or a button shows. Null when there is no such content. */
  open: (ref: ContentRef) => OpenedContent | null;
  tv: () => TvOrder;
  /** Whether the television says that it is on. Null when it says nothing. */
  tvAnswer: (answer: TvState['answer']) => void;
  /** Null when the place stays empty. */
  ad: (request: AdRequest) => AdOffer | null;
}

class HttpProblem extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

/** Serves the page on the screen, the cached media and the current state. Only on this device. */
export class ScreenServer {
  private readonly server: Server;
  private readonly listeners = new Set<ServerResponse>();
  private readonly ping: NodeJS.Timeout;
  private lastSent = '';
  /** Waiting for the page, by an id that only the page has heard. */
  private readonly screenshots = new Map<string, (picture: Buffer) => void>();

  constructor(
    private readonly host: ScreenHost,
    private readonly rendererDir: string,
  ) {
    this.server = createServer((request, response) => {
      this.answer(request, response).catch((error: unknown) => {
        if (response.headersSent) return response.destroy();
        response.writeHead(error instanceof HttpProblem ? error.status : 500).end();
      });
    });
    this.ping = setInterval(() => {
      for (const listener of this.listeners) listener.write(': still here\n\n');
    }, PING_EVERY);
  }

  async listen(port: number): Promise<string> {
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, '127.0.0.1', resolve);
    });
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  close(): void {
    clearInterval(this.ping);
    this.server.close();
    this.server.closeAllConnections();
  }

  /** Tells the page when anything has changed. Can be called as often as you like. */
  refresh(): void {
    const text = JSON.stringify(this.host.state());
    if (text === this.lastSent) return;
    this.lastSent = text;
    for (const listener of this.listeners) listener.write(`data: ${text}\n\n`);
  }

  /** Asks the page for a picture of itself. Rejects when it does not answer in time. */
  screenshot(): Promise<Buffer> {
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.screenshots.delete(id);
        reject(new Error('The screen does not respond.'));
      }, SCREENSHOT_TIME);
      this.screenshots.set(id, (picture) => {
        clearTimeout(timer);
        this.screenshots.delete(id);
        resolve(picture);
      });
      for (const listener of this.listeners) {
        listener.write(`event: screenshot\ndata: ${id}\n\n`);
      }
    });
  }

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    // Keeps out a website that points its own name to this address.
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(request.headers.host ?? '')) {
      throw new HttpProblem(403);
    }
    // And a web page that is shown inside ours. Browsers always say this, and a page cannot change it.
    if (!['same-origin', 'none', undefined].includes(headerOf(request, 'sec-fetch-site'))) {
      throw new HttpProblem(403);
    }
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.setHeader(name, value);
    const { pathname } = new URL(request.url ?? '/', 'http://127.0.0.1');

    if (request.method === 'POST' && pathname === '/api/ad') {
      const offer = this.host.ad(await readBody(request, adRequestSchema));
      return sendJson(response, offer);
    }
    if (request.method === 'POST' && pathname === '/api/open') {
      return sendJson(response, this.host.open(await readBody(request, contentRefSchema)));
    }
    if (request.method === 'POST') {
      if (pathname === '/api/pulse') this.host.pulse(await readBody(request, pulseSchema));
      else if (pathname === '/api/tv') {
        this.host.tvAnswer((await readBody(request, tvAnswerSchema)).answer);
      } else if (pathname === '/api/playback') {
        this.host.played(await readBody(request, playbackEventSchema));
      } else if (pathname.startsWith('/api/screenshot/')) {
        const receive = this.screenshots.get(pathname.slice('/api/screenshot/'.length));
        if (!receive) throw new HttpProblem(404);
        receive(await readBytes(request, 'image/jpeg', MAX_SCREENSHOT_BYTES));
      } else throw new HttpProblem(404);
      response.writeHead(204).end();
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') throw new HttpProblem(405);
    if (pathname === '/api/events') return this.stream(response);
    if (pathname === '/api/health') {
      return sendJson(response, { silenceMs: this.host.silence() });
    }
    if (pathname === '/api/tv') return sendJson(response, this.host.tv());
    if (pathname.startsWith('/media/')) return this.sendMedia(request, response, pathname.slice(7));
    return this.sendPage(response, pathname);
  }

  private stream(response: ServerResponse): void {
    response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    response.write(`retry: 2000\ndata: ${JSON.stringify(this.host.state())}\n\n`);
    this.listeners.add(response);
    response.on('close', () => this.listeners.delete(response));
  }

  private async sendPage(response: ServerResponse, pathname: string): Promise<void> {
    const name = pathname === '/' ? '/index.html' : pathname;
    const type = TYPES[path.extname(name)];
    // Vite only writes names like these, so nothing outside the directory can be asked for.
    if (!type || !/^\/([\w-]+\/)?[\w.-]+$/.test(name)) throw new HttpProblem(404);
    const body = await readFile(path.join(this.rendererDir, name)).catch(() => {
      throw new HttpProblem(404);
    });
    response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' }).end(body);
  }

  /** Chromium asks for parts of a video, for instance when its index is at the end of the file. */
  private async sendMedia(
    request: IncomingMessage,
    response: ServerResponse,
    sha256: string,
  ): Promise<void> {
    const media = this.host.media(sha256);
    if (!media) throw new HttpProblem(404);
    const { size } = await stat(media.file).catch(() => {
      throw new HttpProblem(404);
    });
    const headers = {
      'Content-Type': media.mimeType,
      'Accept-Ranges': 'bytes',
      // It is on this disk already.
      'Cache-Control': 'no-store',
    };
    const range = parseRange(request.headers.range, size);
    if (range === 'invalid') {
      response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
      return;
    }
    const { start, end } = range ?? { start: 0, end: size - 1 };
    response.writeHead(range ? 206 : 200, {
      ...headers,
      'Content-Length': end - start + 1,
      ...(range && { 'Content-Range': `bytes ${start}-${end}/${size}` }),
    });
    if (request.method === 'HEAD') {
      response.end();
      return;
    }
    // The page stops a video whenever it likes. That is no problem worth reporting.
    await pipeline(createReadStream(media.file, { start, end }), response).catch(() => undefined);
  }
}

/** Null to send everything. More than one range is allowed by HTTP, but no browser asks that. */
export function parseRange(
  header: string | undefined,
  size: number,
): { start: number; end: number } | 'invalid' | null {
  const [, first, last] = /^bytes=(\d*)-(\d*)$/.exec(header ?? '') ?? [];
  if (first === undefined || last === undefined || first + last === '') return null;
  const start = first === '' ? Math.max(0, size - Number(last)) : Number(first);
  const end = first === '' || last === '' ? size - 1 : Math.min(Number(last), size - 1);
  return start <= end ? { start, end } : 'invalid';
}

function headerOf({ headers }: IncomingMessage, name: string): string | undefined {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
}

function sendJson(response: ServerResponse, value: object | null): void {
  response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

async function readBody<T extends z.ZodType>(
  request: IncomingMessage,
  schema: T,
): Promise<z.infer<T>> {
  const bytes = await readBytes(request, 'application/json', MAX_BODY);
  try {
    return schema.parse(JSON.parse(bytes.toString('utf8')));
  } catch {
    throw new HttpProblem(400);
  }
}

async function readBytes(request: IncomingMessage, type: string, limit: number): Promise<Buffer> {
  // A form on another website cannot send these types without asking first.
  if (request.headers['content-type'] !== type) throw new HttpProblem(415);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpProblem(413);
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}
