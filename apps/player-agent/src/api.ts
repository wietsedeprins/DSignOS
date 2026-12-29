import { randomUUID } from 'node:crypto';
import {
  type CommandResult,
  deviceCredentialSchema,
  type Heartbeat,
  heartbeatReplySchema,
  pairingOfferSchema,
  type PlaybackEvent,
  serverTimeSchema,
  volumeSchema,
} from '@dsignos/contracts';
import { appFeedsReplySchema, manifestReplySchema } from '@dsignos/player-protocol';
import { z } from 'zod';
import type { Clock } from './clock.js';

const TIMEOUT = 15_000;

/** The server answered, but not with what was asked. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    path: string,
  ) {
    super(`HTTP ${status} for ${path}`);
  }
}

/** A newer server may know commands that this player does not. It answers those with "failed". */
const replySchema = heartbeatReplySchema.extend({
  commands: z.array(z.object({ id: z.uuid(), type: z.string(), volume: volumeSchema.optional() })),
});
export type Reply = z.infer<typeof replySchema>;
export type Command = Reply['commands'][number];

/** The part of the DSignOS API that is for players. See docs/PLAYER.md. */
export class Api {
  constructor(
    private readonly server: string,
    private readonly clock: Clock,
  ) {}

  offerPairing() {
    return this.call(pairingOfferSchema, 'POST', '/pairing-codes');
  }

  heartbeat(credential: string, body: Heartbeat): Promise<Reply> {
    return this.call(replySchema, 'POST', '/heartbeat', { credential, body });
  }

  rotateCredential(credential: string) {
    return this.call(deviceCredentialSchema, 'POST', '/credential', { credential });
  }

  async acknowledge(credential: string, id: string, body: CommandResult): Promise<void> {
    await this.call(z.null(), 'POST', `/commands/${id}/ack`, { credential, body });
  }

  async sendScreenshot(credential: string, id: string, picture: Buffer): Promise<void> {
    await this.call(z.null(), 'PUT', `/commands/${id}/screenshot`, { credential, picture });
  }

  manifest(credential: string, have: number | null) {
    const query = have === null ? '' : `?have=${have}`;
    return this.call(manifestReplySchema, 'GET', `/manifest${query}`, { credential });
  }

  feeds(credential: string, have: string | null) {
    const query = have === null ? '' : `?have=${have}`;
    return this.call(appFeedsReplySchema, 'GET', `/app-data${query}`, { credential });
  }

  async time(credential: string): Promise<number> {
    return (await this.call(serverTimeSchema, 'GET', '/time', { credential })).now;
  }

  async sendEvents(credential: string, events: PlaybackEvent[]): Promise<void> {
    await this.call(z.unknown(), 'POST', '/events/playback', {
      credential,
      body: { events },
      headers: { 'Idempotency-Key': randomUUID() },
    });
  }

  private async call<T extends z.ZodType>(
    schema: T,
    method: string,
    path: string,
    options: {
      credential?: string;
      body?: object;
      picture?: Buffer;
      headers?: Record<string, string>;
    } = {},
  ): Promise<z.infer<T>> {
    const { credential, body, picture, headers } = options;
    const response = await fetch(`${this.server}/api/v1/players${path}`, {
      method,
      headers: {
        ...headers,
        ...(body && { 'Content-Type': 'application/json' }),
        ...(picture && { 'Content-Type': 'image/jpeg' }),
        ...(credential !== undefined && { Authorization: `Bearer ${credential}` }),
      },
      ...(body && { body: JSON.stringify(body) }),
      ...(picture && { body: new Uint8Array(picture) }),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT),
    });
    const text = await response.text();
    this.clock.learn(response.headers.get('date'));
    if (!response.ok) throw new ApiError(response.status, path.split('?')[0] ?? path);
    return schema.parse(text ? JSON.parse(text) : null);
  }
}
