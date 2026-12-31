import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  ContentRef,
  PlaybackEvent,
  PlayerProblem,
  Telemetry,
  TvState,
} from '@dsignos/contracts';
import {
  type Asset,
  assetsOf,
  type OpenedContent,
  type Pulse,
  type ScreenState,
} from '@dsignos/player-protocol';
import { Ads } from './ads.js';
import { Api } from './api.js';
import { Cache } from './cache.js';
import { Clock } from './clock.js';
import { Cloud } from './cloud.js';
import { Commands, rebootDevice } from './commands.js';
import type { Config } from './config.js';
import { Feeds } from './feeds.js';
import { log, reasonOf } from './log.js';
import type { Program } from './program.js';
import { Rules, type Urgency } from './rules.js';
import { ScreenServer } from './server.js';
import { Store } from './store.js';
import { Sync } from './sync.js';
import { measure, temperature } from './telemetry.js';
import { WifiSetup } from './wifi.js';

const SILENT_AFTER = 60_000;
/** The program that asks the television reports every few seconds. */
const TV_ANSWER_FOR = 60_000;
const RECHECK_AFTER = 10 * 60_000;
/** How long the dashboard keeps showing that a picture or video could not be played. */
const MEDIA_PROBLEM_FOR = 10 * 60_000;

/** Puts the parts together: what the server says, what is on disk, and what the screen shows. */
export class Agent {
  private readonly clock = new Clock();
  private readonly store: Store;
  private readonly cache: Cache;
  private readonly ads: Ads;
  private readonly rules: Rules;
  private readonly sync: Sync;
  private readonly wifi: WifiSetup | null;
  private readonly feeds: Feeds;
  private readonly cloud: Cloud;
  private readonly server: ScreenServer;
  private readonly build: string;
  private readonly startedAt = performance.now();

  private refreshes = 0;
  private pulse: (Pulse & { at: number }) | null = null;
  private tvAnswer: { answer: TvState['answer']; at: number } | null = null;
  private shown: Program | null = null;
  private files = new Map<string, Asset>();
  private readonly rechecked = new Map<string, number>();
  private mediaFailedAt = -Infinity;
  private round: NodeJS.Timeout | undefined;
  private tick: NodeJS.Timeout | undefined;
  private stopped = false;
  /** When the last round with the server ended, whether or not it went well. */
  lastRoundAt = performance.now();

  constructor(
    private readonly config: Config,
    private readonly version: string,
  ) {
    const page = readFileSync(path.join(config.rendererDir, 'index.html'));
    this.build = createHash('sha256').update(page).digest('hex').slice(0, 12);
    this.store = new Store(config.stateDir);
    this.cache = new Cache(config.stateDir);
    this.ads = new Ads(this.store);
    const api = new Api(config.server, this.clock);
    this.rules = new Rules(this.store);
    const now = () => this.clock.now();
    this.sync = new Sync(this.store, this.cache, api, this.rules, now);
    this.wifi = config.wifiSetup
      ? new WifiSetup({ isPaired: () => this.store.playerId !== null })
      : null;
    this.feeds = new Feeds(this.store, api);
    const commands = new Commands(this.store, api, {
      refresh: () => {
        this.refreshes++;
        this.sync.hurry();
      },
      reboot: config.allowReboot ? rebootDevice : null,
      setVolume: (volume) => {
        this.rules.setVolume(volume, now());
        this.server.refresh();
      },
      switchTv: (power) => {
        this.rules.switchTv(power, now());
        this.server.refresh();
      },
      screenshot: () => this.server.screenshot(),
    });
    const telemetry = () => measure(config.stateDir, version, this.current());
    this.cloud = new Cloud(this.store, api, this.clock, this.sync, this.feeds, commands, telemetry);
    this.server = new ScreenServer(
      {
        state: () => this.state(),
        media: (sha256) => this.media(sha256),
        pulse: (pulse) => (this.pulse = { ...pulse, at: performance.now() }),
        silence: () => this.pulse && performance.now() - this.pulse.at,
        played: (event) => this.played(event),
        open: (ref) => this.open(ref),
        tv: () => this.rules.order(now(), this.urgency),
        tvAnswer: (answer) => (this.tvAnswer = { answer, at: performance.now() }),
        ad: (request) => this.ads.offer(this.sync.program, request, this.clock.now()),
      },
      config.rendererDir,
    );
  }

  /** Answers the address of the page. It works at once, with or without a connection. */
  async start(): Promise<string> {
    await this.sync.start();
    const address = await this.server.listen(this.config.port);
    const refresh = () => this.server.refresh();
    this.sync.on('change', refresh);
    this.feeds.on('change', refresh);
    this.cloud.on('change', refresh);
    this.wifi?.on('change', refresh);
    this.wifi?.start();
    // Notices when the next item of the schedule begins.
    this.watch();
    void this.talk();
    return address;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.round);
    clearTimeout(this.tick);
    this.sync.stop();
    this.server.close();
    await this.wifi?.stop();
    await this.sync.settled();
    this.store.close();
  }

  /** One line for the journal, to follow memory, heat and dropped frames during a long test. */
  health(): string {
    const memory = Math.round(process.memoryUsage.rss() / 1024 / 1024);
    const frames = this.pulse?.frames ?? { total: 0, dropped: 0 };
    return [
      `state=${this.condition()}`,
      `manifest=${this.sync.program?.manifest.version ?? 'none'}`,
      `agent_memory_mb=${memory}`,
      `temperature_c=${temperature() ?? 'unknown'}`,
      `video_frames=${frames.total}`,
      `dropped=${frames.dropped}`,
      `events_waiting=${this.store.countEvents()}`,
    ].join(' ');
  }

  /** At every whole second, so that screens in sync change at the same moment. */
  private watch(): void {
    if (this.stopped) return;
    this.tick = setTimeout(
      () => {
        this.server.refresh();
        this.restartInTime();
        this.watch();
      },
      1_000 - (this.clock.now() % 1_000) + 1,
    );
  }

  private restartInTime(): void {
    if (!this.config.allowReboot) return;
    if (!this.rules.mustRestart(this.clock.now(), os.uptime(), this.urgency)) return;
    log('Restarting, as every day');
    rebootDevice().catch((error: unknown) => log(`Restarting failed: ${reasonOf(error)}`));
  }

  private get urgency(): Urgency {
    return this.sync.program?.urgencyAt(this.clock.now()) ?? null;
  }

  private get television() {
    return this.rules.television(this.clock.now(), this.urgency);
  }

  private open(ref: ContentRef): OpenedContent | null {
    const { program } = this.sync;
    const content = program?.open(ref, this.clock.now());
    return program && content ? { content, manifestVersion: program.manifest.version } : null;
  }

  private async talk(): Promise<void> {
    const pause = await this.cloud.round();
    this.lastRoundAt = performance.now();
    this.server.refresh();
    if (!this.stopped) this.round = setTimeout(() => void this.talk(), pause);
  }

  private state(): ScreenState {
    const { program } = this.sync;
    const off = this.television.wanted !== 'on';
    // Nothing plays on a screen that nobody can see, so nothing is counted either.
    const now = off ? null : (program?.at(this.clock.now()) ?? null);
    return {
      build: `${this.build}.${this.refreshes}`,
      rotation: this.config.rotation,
      timezone: program?.manifest.timezone ?? 'Europe/Brussels',
      clockOffsetMs: this.clock.offsetMs,
      volume: this.rules.volume(this.clock.now()),
      appData: this.feeds.apps,
      pairing: this.cloud.pairing,
      off,
      wifi: this.wifi?.help ?? null,
      triggers: program?.triggers ?? [],
      playing: program && now && { ...now, manifestVersion: program.manifest.version },
      notice:
        now || off || this.sync.waitsForNight
          ? null
          : this.sync.isDownloading
            ? 'downloading'
            : (program?.isEmpty ?? true)
              ? 'nothing_planned'
              : null,
    };
  }

  /** What the dashboard shows about this player. */
  private current() {
    const { program } = this.sync;
    const { wanted, byHand } = this.television;
    const state = this.condition();
    const now = state === 'playing' ? program?.at(this.clock.now()) : null;
    return {
      ...{ state, problem: this.problem() },
      volume: this.rules.volume(this.clock.now()),
      tv: { wanted, byHand, answer: this.answerOfTv },
      waitsForNight: this.sync.waitsForNight,
      manifestVersion: program?.manifest.version ?? null,
      playing: now ? { type: now.content.type, id: now.content.id } : null,
    };
  }

  private get answerOfTv(): TvState['answer'] {
    const { tvAnswer } = this;
    return tvAnswer && performance.now() - tvAnswer.at < TV_ANSWER_FOR ? tvAnswer.answer : null;
  }

  private condition(): Telemetry['state'] {
    if (this.isScreenSilent) return 'error';
    if (this.pulse?.playing) return 'playing';
    return this.problem() ? 'error' : 'idle';
  }

  private problem(): PlayerProblem | null {
    if (this.isScreenSilent) return 'screen_silent';
    if (this.sync.problem) return this.sync.problem;
    return performance.now() - this.mediaFailedAt < MEDIA_PROBLEM_FOR ? 'media_failed' : null;
  }

  private get isScreenSilent(): boolean {
    return performance.now() - (this.pulse?.at ?? this.startedAt) > SILENT_AFTER;
  }

  private assets(): Map<string, Asset> {
    const { program } = this.sync;
    if (this.shown !== program) {
      // The page still plays the old content until the new is ready to be shown.
      const assets = program ? [this.shown, program] : [];
      this.files = new Map(
        assets.flatMap((it) =>
          it ? assetsOf(it.manifest).map((asset) => [asset.sha256, asset]) : [],
        ),
      );
      this.shown = program;
    }
    return this.files;
  }

  private media(sha256: string) {
    const asset = this.assets().get(sha256);
    return asset ? { file: this.cache.fileOf(sha256), mimeType: asset.mimeType } : null;
  }

  private played(event: PlaybackEvent): void {
    // Without access there is nobody to tell, but a suspension can end.
    const isNew = this.store.playerId !== null && this.store.addEvent(event);
    this.ads.played(event, isNew, this.sync.program);
    if (event.result !== 'error') return;
    this.mediaFailedAt = performance.now();
    log(`Media ${event.mediaId} could not be shown: ${event.errorCode}`);
    const asset = [...this.assets().values()].find(({ mediaId }) => mediaId === event.mediaId);
    const last = this.rechecked.get(event.mediaId) ?? -Infinity;
    if (!asset || performance.now() - last < RECHECK_AFTER) return;
    this.rechecked.set(event.mediaId, performance.now());
    this.sync.recheck(asset).catch((error: unknown) => log(`Check failed: ${reasonOf(error)}`));
  }
}
