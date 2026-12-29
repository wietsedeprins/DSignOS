import { EventEmitter } from 'node:events';
import { MAX_EVENT_BATCH, type PlaybackEvent, type Telemetry } from '@dsignos/contracts';
import { type Api, ApiError, type Reply } from './api.js';
import type { Clock } from './clock.js';
import type { Commands } from './commands.js';
import type { Feeds } from './feeds.js';
import { log, reasonOf } from './log.js';
import type { Identity, Store } from './store.js';
import type { Sync } from './sync.js';

const DEFAULT_PAUSE = 30_000;
/** Somebody is standing at the screen with the code. */
const PAIRING_PAUSE = 4_000;
/** The API accepts five minutes of difference. */
const AHEAD_LIMIT = 4 * 60_000;
const BATCHES_PER_ROUND = 10;
/** The clocks of two devices drift apart by a few milliseconds in this time. */
const TUNE_EVERY = 2 * 60_000;

const isUnauthorized = (error: unknown) => error instanceof ApiError && error.status === 401;

/** Talks to the DSignOS API: pairing, heartbeats, commands, and the playback log. */
export class Cloud extends EventEmitter<{ change: [] }> {
  /** Null while the device has access. The code is null while the server cannot be reached. */
  pairing: { code: string | null } | null = null;
  private offerExpiresAt = 0;
  private pause = DEFAULT_PAUSE;
  private lastProblem = '';
  private tunedAt = -Infinity;

  constructor(
    private readonly store: Store,
    private readonly api: Api,
    private readonly clock: Clock,
    private readonly sync: Sync,
    private readonly feeds: Feeds,
    private readonly commands: Commands,
    private readonly measure: () => Promise<Telemetry>,
  ) {
    super();
    if (!store.identity) this.pairing = { code: null };
  }

  /** One round. Answers how long to wait for the next one. Never throws. */
  async round(): Promise<number> {
    try {
      await this.connect();
      this.report('');
    } catch (error) {
      this.report(reasonOf(error));
    }
    if (this.pairing) return PAIRING_PAUSE;
    // Spread out, so that a thousand players do not all call at once after a failure.
    return this.pause * (0.9 + Math.random() * 0.2);
  }

  private async connect(): Promise<void> {
    const { identity } = this.store;
    if (identity) {
      const reply = await this.beatOrNull(identity.credential);
      if (reply) return this.work(identity, reply);
      if (this.store.previousCredential !== null) {
        // The new credential never became valid. The next round uses the old one again.
        this.store.restorePreviousCredential();
        return;
      }
      // Access was taken away or the customer is suspended. What is here keeps playing.
    }
    await this.pair();
  }

  private async work(identity: Identity, reply: Reply): Promise<void> {
    this.store.confirmCredential();
    if (this.pairing) {
      this.pairing = null;
      this.store.dropPending();
      this.offerExpiresAt = 0;
      this.emit('change');
    }
    if (this.store.becomePlayer(reply.playerId)) this.sync.reset();
    this.pause = Math.max(5, reply.heartbeatSeconds) * 1_000;

    const { credential } = identity;
    const steps = [
      () => this.commands.handle(credential, reply.commands),
      () => this.sync.poll(identity),
      () => this.tune(credential),
      () => this.feeds.poll(identity, this.sync.program),
      () => this.sendEvents(credential),
      () => (reply.rotateCredential ? this.rotate(credential) : undefined),
    ];
    // One problem must not stop the rest: events still go out when a manifest is wrong.
    const problems: string[] = [];
    for (const step of steps) {
      try {
        await step();
      } catch (error) {
        problems.push(reasonOf(error));
      }
    }
    if (problems.length > 0) throw new Error(problems.join('; '));
  }

  /** Only screens that play in sync need the exact time. */
  private async tune(credential: string): Promise<void> {
    if (!this.sync.program?.manifest.sync) return this.clock.relax();
    if (this.clock.isPrecise && performance.now() - this.tunedAt < TUNE_EVERY) return;
    await this.clock.tune(() => this.api.time(credential));
    this.tunedAt = performance.now();
  }

  private async pair(): Promise<void> {
    this.setCode(this.pairing?.code ?? null);
    const { pending } = this.store;
    const usable = performance.now() < this.offerExpiresAt;
    // Also after a restart or at the last moment: the code may have been entered in the meantime.
    const entered =
      pending &&
      (await this.beatOrNull(pending.credential, true).catch((error: unknown) => {
        if (!usable) this.setCode(null);
        throw error;
      }));
    if (entered) {
      this.store.acceptPending();
      log('Paired');
      // Does the work of a first round without waiting for the next one.
      const identity = this.store.identity;
      const reply = identity && (await this.beatOrNull(identity.credential, true));
      if (identity && reply) await this.work(identity, reply);
      return;
    }
    if (this.pairing?.code && usable) return;
    try {
      const { code, credential, manifestKey, expiresInSeconds } = await this.api.offerPairing();
      this.store.savePending({ credential, manifestKey });
      this.offerExpiresAt = performance.now() + expiresInSeconds * 1_000;
      this.setCode(code);
    } catch (error) {
      this.setCode(null);
      throw error;
    }
  }

  private setCode(code: string | null): void {
    if (this.pairing && this.pairing.code === code) return;
    this.pairing = { code };
    this.emit('change');
  }

  /**
   * Null when this credential gives no access. Just after pairing, this may be the player of another
   * customer, who must not hear what played before.
   */
  private async beatOrNull(credential: string, isNew = false): Promise<Reply | null> {
    try {
      return await this.beat(credential, isNew);
    } catch (error) {
      if (isUnauthorized(error)) return null;
      // The answer has corrected our clock, so the next attempt has the right time.
      if (!(error instanceof ApiError) || error.status !== 409) throw error;
      return await this.beat(credential, isNew);
    }
  }

  private async beat(credential: string, isNew: boolean): Promise<Reply> {
    const telemetry = await this.measure();
    if (isNew) Object.assign(telemetry, { manifestVersion: null, playing: null });
    const now = this.clock.now();
    // Always newer than the last one, unless that one had a time that was far wrong.
    const next = this.store.lastHeartbeatAt + 1;
    const sentAt = next > now + AHEAD_LIMIT ? now : Math.max(now, next);
    const body = { ...telemetry, sentAt: new Date(sentAt).toISOString() };
    const reply = await this.api.heartbeat(credential, body);
    this.store.lastHeartbeatAt = sentAt;
    return reply;
  }

  private async rotate(current: string): Promise<void> {
    const { credential } = await this.api.rotateCredential(current);
    this.store.rotateCredential(credential);
    log('Credential renewed');
  }

  private async sendEvents(credential: string): Promise<void> {
    for (let batch = 0; batch < BATCHES_PER_ROUND; batch++) {
      const events = this.store.events(MAX_EVENT_BATCH);
      if (events.length === 0) return;
      try {
        await this.api.sendEvents(credential, events);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 400) throw error;
        // One wrong event must not hold up all the others forever.
        await this.sendInParts(credential, events);
      }
      this.store.removeEvents(events.map(({ eventId }) => eventId));
    }
  }

  private async sendInParts(credential: string, events: PlaybackEvent[]): Promise<void> {
    // By halves, because the API limits the number of requests.
    if (events.length === 1) return log('The server refused a playback event, dropped it');
    const middle = Math.ceil(events.length / 2);
    for (const part of [events.slice(0, middle), events.slice(middle)]) {
      try {
        await this.api.sendEvents(credential, part);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 400) throw error;
        await this.sendInParts(credential, part);
      }
    }
  }

  /** The same problem every half minute would only fill the log. */
  private report(problem: string): void {
    if (problem === this.lastProblem) return;
    this.lastProblem = problem;
    log(problem ? `Server: ${problem}` : 'Server: connected');
  }
}
