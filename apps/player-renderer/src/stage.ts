import { type AppMoment, canBrowse, describeApp } from '@dsignos/app-views';
import {
  type AppData,
  type ContentRef,
  isBrowsable,
  isDrawn,
  isLive,
  type PlaybackEvent,
  type Transition,
  type When,
  type ZoneAction,
} from '@dsignos/contracts';
import type {
  AdOffer,
  AdRequest,
  OpenedContent,
  ScreenAppItem,
  ScreenCanvas,
  ScreenElementItem,
  ScreenItem,
  ScreenLayoutItem,
  ScreenState,
  ScreenTrigger,
  ScreenWall,
  ScreenZone,
} from '@dsignos/player-protocol';
import { isRunning, toLocal } from '@dsignos/scheduling';
import { prepareLive } from './live';
import {
  type Medium,
  prepare,
  prepareApp,
  prepareBrowse,
  prepareElement,
  type Problem,
  sleep,
} from './media';
import { Sequence, type Slot } from './sequence';
import { flatten, type Turn, turnAt } from './timeline';
import { type Page, Visit } from './visit';

/** New content takes over when it is ready, but does not wait longer than this. */
const PREPARE_LIMIT = 5_000;
const RETRY_AFTER = 5_000;
/** How often to look whether the hours of what is shown are over. */
const LOOK_EVERY = 1_000;
const TRANSITION = 600;
/** So long after a touch somebody still looks at what is planned. */
const BROWSING = 60_000;
/** Gives the page a breath in a very large playlist without anything to show. */
const MOST_LOOKS = 10_000;
/** More than a layout can have, to give zones within a zone a number of their own. */
const ZONES_WITHIN = 100;
/** What is planned waits for a visitor, but not longer than this. */
const LONGEST_VISIT = 10 * 60_000;
/** Before the end of a turn, when the next one gets ready. */
const READY_BEFORE = 4_000;
/** What is this close to its end is not worth showing any more. */
const TOO_SHORT = 700;
/** The longest time that a timer can wait. */
const LONGEST_WAIT = 2 ** 31 - 1;
/** Of a video that is still to be loaded. */
const UNKNOWN_LENGTH = 24 * 60 * 60_000;

export interface StageHost {
  /** The time according to the server. */
  now: () => number;
  timezone: () => string;
  /** What the server fetched for this app. */
  appData: (appId: string) => AppData | null;
  /** An advertisement brings its own `eventId`. */
  report: (
    event: Omit<PlaybackEvent, 'eventId' | 'manifestVersion'> & { eventId?: string },
  ) => void;
  /** Null when the place stays empty. Never rejects. */
  requestAd: (request: AdRequest) => Promise<AdOffer | null>;
  /** Whether an offer may still start now. */
  isCurrent: (offer: AdOffer) => boolean;
  /** How far the page is turned, in degrees. */
  rotation: () => number;
  /** What a touch or a button shows. Null when it is not there. Never rejects. */
  open: (ref: ContentRef) => Promise<OpenedContent | null>;
}

/** Something that has its turn, loading or loaded. */
interface Loaded {
  slot: Slot;
  item: ScreenItem | ScreenAppItem | ScreenElementItem | ScreenLayoutItem;
  medium: Medium;
  offer: AdOffer | null;
}

/** Something that has its turn at the same moment on several screens. */
interface Synced extends Loaded {
  turn: Turn;
  /** Takes it away. */
  leave: () => void;
}

export type Playing = NonNullable<ScreenState['playing']>;

/**
 * Shows what is planned, and what a visitor or a button asks for in between. One makes way for the
 * other without a black moment.
 */
export class Stage {
  private current: Scene | null = null;
  /** The television is off or shows another device. */
  private isOff = false;
  /** What is planned now. */
  private base: Playing | null = null;
  private visit: Visit | null = null;
  /** When somebody last used something in what is planned, such as a catalogue. */
  private browsedAt = -Infinity;
  /** Since when something else is planned, while a visitor is busy. */
  private waitingSince: number | null = null;
  /** Counts up, so that an answer that comes too late is dropped. */
  private turn = 0;
  /** The button that is waiting for its content. */
  private asked: string | null = null;

  constructor(
    private readonly box: HTMLElement,
    private readonly host: StageHost,
  ) {
    box.addEventListener(
      'pointerdown',
      ({ target }) => {
        this.visit?.touch();
        if (target instanceof Element && target.closest('.browse, .touchable')) {
          this.browsedAt = performance.now();
        }
      },
      { capture: true },
    );
    setInterval(() => this.look(), LOOK_EVERY);
  }

  show(playing: Playing | null, isOff: boolean): void {
    this.base = playing;
    this.isOff = isOff;
    const wall = playing?.sync?.wall ?? null;
    this.box.classList.toggle('wall', wall !== null);
    placeWall(this.box, wall);
    if (this.isBlocked) this.leave();
    else this.update();
  }

  get isPlaying(): boolean {
    return this.current?.isPlaying ?? false;
  }

  /** A button or sensor. One that keeps giving the same signal keeps its content on the screen. */
  signal(trigger: ScreenTrigger, isHeld: boolean): void {
    if (this.isBlocked || this.asked === trigger.id) return;
    if (this.visit) {
      // Somebody at the screen goes before a sensor that notices them.
      if (this.visit.triggerId === null) return;
      if (this.visit.triggerId === trigger.id) return this.visit.touch();
    }
    // A button that hangs must not keep coming back.
    if (!isHeld) void this.open(trigger.content, trigger);
  }

  /** Nobody can leave an emergency, a television that is off, or a picture that is larger than this screen. */
  private get isBlocked(): boolean {
    if (this.isOff) return true;
    return this.base !== null && (this.base.urgent || this.base.sync?.wall != null);
  }

  private act(action: ZoneAction): void {
    if (this.isBlocked) return;
    if (action.type === 'show') void this.open(action.content, null);
    else if (action.type === 'back') this.back();
    else this.leave();
  }

  private async open(ref: ContentRef, trigger: ScreenTrigger | null): Promise<void> {
    const turn = ++this.turn;
    this.asked = trigger?.id ?? null;
    const opened = await this.host.open(ref);
    if (turn !== this.turn) return;
    this.asked = null;
    if (!opened || this.isBlocked) return;
    const { content, manifestVersion } = opened;
    const playing: Playing = {
      ...{ key: `visit/${turn}`, content, manifestVersion, music: this.base?.music ?? null },
      ...{ urgent: false, sync: null },
    };
    // A playlist ends by itself.
    const idleMs =
      content.type === 'playlist' ? null : trigger ? trigger.seconds * 1_000 : content.idleMs;
    if (trigger || !this.visit) this.visit = new Visit(trigger?.id ?? null);
    this.visit.open({ playing, idleMs });
    this.update();
  }

  private back(): void {
    // What was still on its way belonged to the page that closes.
    this.turn++;
    this.asked = null;
    if (this.visit && !this.visit.back()) return this.leave();
    this.update();
  }

  /** Back to what is planned. */
  private leave(): void {
    this.turn++;
    this.asked = null;
    this.visit = null;
    this.browsedAt = -Infinity;
    this.update();
  }

  private look(): void {
    if (this.visit?.isOver) return this.leave();
    if (this.waitingSince === null) return;
    if (performance.now() - this.waitingSince > LONGEST_VISIT) this.leave();
    else this.update();
  }

  private update(): void {
    const now = performance.now();
    const key = this.base?.key ?? null;
    const page = this.visit?.page ?? null;
    const isBrowsing =
      !this.base?.urgent &&
      this.current !== null &&
      this.current.key === this.shownBase &&
      now - this.browsedAt < BROWSING;
    const isWaiting = key !== this.shownBase && (page !== null || isBrowsing);
    this.waitingSince = isWaiting ? (this.waitingSince ?? now) : null;
    if (!page) {
      if (isWaiting) return;
      this.shownBase = key;
    }
    this.play(page?.playing ?? this.base, page);
  }

  /** The key of what was last shown of what is planned. */
  private shownBase: string | null = null;

  private play(playing: Playing | null, page: Page | null): void {
    if (playing?.key === this.current?.key) return;
    const previous = this.current;
    if (!playing) {
      this.current = null;
      previous?.stop();
      return;
    }
    const scene = new Scene(playing, this.box, this.host, previous, {
      act: (action) => this.act(action),
      // Somebody who touched the screen must be able to go back. A button has nobody at the screen.
      hasWayBack:
        page === null ||
        (this.visit?.triggerId != null && this.visit.isFirst) ||
        playing.content.zones.some(({ action }) => action !== null && action.type !== 'show'),
      onEnd: page && playing.content.type === 'playlist' ? () => this.back() : null,
    });
    this.current = scene;
    scene.start();
  }
}

/**
 * Makes the stage as large as the wall, with this screen in front of its own part. What is behind the
 * edges of the screens is not shown, so that a line goes on straight.
 */
function placeWall({ style }: HTMLElement, wall: ScreenWall | null): void {
  if (!wall) {
    for (const name of ['inset', 'width', 'height']) style.removeProperty(name);
    return;
  }
  const { columns, rows, column, row, gap } = wall;
  style.inset = 'auto';
  style.left = `calc(${-column * (1 + gap)} * 100cqw)`;
  style.top = `calc(${-row} * (100cqh + ${gap} * 100cqw))`;
  style.width = `calc(${columns + (columns - 1) * gap} * 100cqw)`;
  style.height = `calc(${rows} * 100cqh + ${(rows - 1) * gap} * 100cqw)`;
}

interface SceneOptions {
  act: (action: ZoneAction) => void;
  /** Without one, the scene draws a button to go back. */
  hasWayBack: boolean;
  /** Set when everything plays once. The last picture stays until something else is there. */
  onEnd: (() => void) | null;
}

class Scene {
  readonly key: string;
  private readonly picture: Picture;
  private readonly stopping = new AbortController();

  constructor(
    playing: Playing,
    box: HTMLElement,
    host: StageHost,
    /** Stays visible until this one is ready. */
    private previous: Scene | null,
    { act, hasWayBack, onEnd }: SceneOptions,
  ) {
    this.key = playing.key;
    const stop = this.stopping.signal;
    this.picture = new Picture(playing.content, {
      ...{ playing, host, stop, go: Promise.resolve(), act, onEnd },
      anchor: playing.sync && 0,
    });
    this.picture.element.style.visibility = 'hidden';
    if (!hasWayBack) this.picture.element.append(closeButton(() => act({ type: 'back' })));
    box.append(this.picture.element);
  }

  get isPlaying(): boolean {
    return this.picture.isPlaying;
  }

  start(): void {
    void this.picture.start().then(() => {
      if (this.stopping.signal.aborted) return;
      this.picture.element.style.visibility = 'visible';
      this.previous?.stop();
      this.previous = null;
    });
  }

  stop(): void {
    this.previous?.stop();
    this.previous = null;
    this.stopping.abort();
    this.picture.element.remove();
  }
}

/** What everything in one picture shares. */
interface Setting {
  playing: Playing;
  host: StageHost;
  stop: AbortSignal;
  /** Resolves when people can see it. Until then it only gets ready. */
  go: Promise<unknown>;
  /** The zone that this picture is in, when it is a layout in a playlist. */
  within?: number;
  act: SceneOptions['act'];
  onEnd: SceneOptions['onEnd'];
  /** In sync: the moment at which every round is counted from. Null for a screen by itself. */
  anchor: number | null;
}

/** A canvas with its zones: the whole screen, or a layout that has its turn in a playlist. */
class Picture {
  readonly element = document.createElement('div');
  private readonly zones: ZonePlayer[];

  constructor(
    { canvas, zones }: Pick<ScreenCanvas, 'canvas' | 'zones'>,
    private readonly setting: Setting,
  ) {
    this.element.className = 'canvas';
    placeCanvas(this.element, canvas);
    const size = canvas ?? { width: 1, height: 1 };
    this.zones = zones.map((zone, index) => {
      const element = document.createElement('div');
      element.className = 'zone';
      element.style.left = `${(zone.x / size.width) * 100}%`;
      element.style.top = `${(zone.y / size.height) * 100}%`;
      element.style.width = `${(zone.width / size.width) * 100}%`;
      element.style.height = `${(zone.height / size.height) * 100}%`;
      const { action } = zone;
      if (action) {
        element.classList.add('touchable');
        element.addEventListener('click', () => setting.act(action));
      }
      this.element.append(element);
      const { within } = setting;
      const number = within === undefined ? index : (within + 1) * ZONES_WITHIN + index;
      // A layout in a layout is never made, and would be too much for the device.
      const layouts = canvas === null && within === undefined;
      return new ZonePlayer(zone, { ...setting, number, layouts, box: element });
    });
  }

  get isPlaying(): boolean {
    return this.zones.some((zone) => zone.isPlaying);
  }

  /** Resolves when there is something to see in every zone, or after a while. */
  async start(): Promise<void> {
    const ready = Promise.all(this.zones.map((zone) => zone.start()));
    await Promise.race([ready, sleep(PREPARE_LIMIT, this.setting.stop)]);
  }
}

/** In a corner where an app has no buttons of its own. */
function closeButton(onPress: () => void): HTMLElement {
  const element = document.createElement('div');
  element.className = 'zone touchable go-back';
  element.setAttribute('role', 'button');
  element.setAttribute('aria-label', 'Sluiten');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M5 5L19 19M19 5L5 19');
  svg.append(path);
  element.append(svg);
  element.addEventListener('click', onPress);
  return element;
}

function placeCanvas(element: HTMLElement, canvas: ScreenCanvas['canvas']): void {
  if (!canvas) {
    element.style.inset = '0';
    return;
  }
  // The layout keeps its shape. A screen with another shape gets black bars.
  const { width, height, background } = canvas;
  element.style.background = background;
  element.style.width = `min(100cqw, ${(width / height) * 100}cqh)`;
  element.style.height = `min(100cqh, ${(height / width) * 100}cqw)`;
  element.style.left = '50%';
  element.style.top = '50%';
  element.style.transform = 'translate(-50%, -50%)';
}

class ZonePlayer {
  isPlaying = false;
  private readonly sequence: Sequence;
  /** Everything that can fail in one round. */
  private readonly size: number;
  private rounds = 0;

  constructor(
    private readonly zone: ScreenZone,
    private readonly setting: Setting & { number: number; layouts: boolean; box: HTMLElement },
  ) {
    const { lists } = setting.playing.content;
    this.sequence = new Sequence(zone, lists, (when) => this.isOpen(when));
    this.size = [zone, ...Object.values(lists)].reduce((sum, { items }) => sum + items.length, 0);
  }

  /** Resolves when there is something to see, or when it is clear that there is nothing. */
  start(): Promise<void> {
    const { anchor } = this.setting;
    return new Promise(
      (resolve) => void (anchor === null ? this.run(resolve) : this.runInSync(resolve, anchor)),
    );
  }

  /** Every item in it had its turn, and it plays only once. */
  private get isDone(): boolean {
    return this.setting.onEnd !== null && this.rounds > 0;
  }

  private async run(onReady: () => void): Promise<void> {
    const { stop, go } = this.setting;
    let shown: Loaded | null = null;
    let next = this.load(shown);
    let failures = 0;
    let isWaiting = true;
    const hide = () => {
      shown?.medium.dispose();
      shown = null;
    };
    while (!stop.aborted) {
      let loaded = await next;
      // It can also have broken down after it was chosen to stay.
      const isGone = loaded === shown && loaded?.medium.isBroken?.() === true;
      if (loaded && (isGone || !this.mayStart(loaded))) {
        // Its hours are over, or it was withdrawn while the previous item played.
        if (loaded !== shown) loaded.medium.dispose();
        loaded = await this.load(shown);
      }
      if (this.isDone) {
        if (loaded !== shown) loaded?.medium.dispose();
        onReady();
        if (!stop.aborted) this.setting.onEnd?.();
        // What was last on the screen stays until the next picture is there.
        await sleep(LONGEST_WAIT, stop);
        break;
      }
      if (!loaded) {
        // Nothing may be shown now, so also not what was there. The other zones need not wait.
        hide();
        this.isPlaying = false;
        onReady();
        await sleep(RETRY_AFTER, stop);
        next = this.load(shown);
        continue;
      }
      if (loaded !== shown) {
        const { medium } = loaded;
        const problem = await orStopped(medium.ready, stop);
        if (stop.aborted) {
          medium.dispose();
          break;
        }
        if (problem) {
          this.report(loaded, this.setting.host.now(), 'error', problem);
          medium.dispose();
          failures++;
          if (shown && !this.isAvailable(shown)) hide();
          // When nothing works, try quietly instead of as fast as possible.
          if (failures >= this.size) {
            this.isPlaying = false;
            await sleep(RETRY_AFTER, stop);
          }
          next = this.load(shown);
          continue;
        }
        failures = 0;
        await change(shown, medium, this.zone.transition, stop);
        hide();
        shown = loaded;
      }
      this.isPlaying = true;
      onReady();
      if (isWaiting) {
        await orStopped(go, stop);
        isWaiting = false;
        if (stop.aborted) break;
        // Much can have changed when it had to wait for its turn.
        if (!this.mayStart(loaded)) {
          next = this.load(shown);
          continue;
        }
      }

      next = this.load(shown);
      const startedAt = this.setting.host.now();
      const problem = await this.play(loaded);
      const result = problem ? 'error' : stop.aborted ? 'interrupted' : 'completed';
      this.report(loaded, startedAt, result, problem);
    }
    this.isPlaying = false;
    const last: Loaded | null = shown;
    void next.then((loaded) => {
      if (loaded !== last) loaded?.medium.dispose();
    });
    hide();
  }

  // ---- In sync with other screens ------------------------------------------------------------

  /**
   * Every screen works out by itself what has its turn, from the clock and the lengths of everything
   * in the list. So none leads the others, and one that was off is right again at once.
   */
  private async runInSync(onReady: () => void, anchor: number): Promise<void> {
    const { stop, host } = this.setting;
    const { lists } = this.setting.playing.content;
    const slots = flatten(this.zone, lists).filter(({ item }) => item.kind !== 'ad');
    let shown: Synced | null = null;
    let coming: Synced | null = null;
    while (!stop.aborted) {
      // It gets ready before its time.
      const from = Math.max(host.now(), shown?.turn.end ?? anchor);
      const turn = this.turnAt(slots, anchor, from);
      if (!turn) {
        shown?.leave();
        shown = null;
        this.isPlaying = false;
        onReady();
        await sleep(LOOK_EVERY, stop);
        continue;
      }
      coming = this.prepareTurn(turn);
      const problem = await orStopped(coming.medium.ready, stop);
      if (stop.aborted) break;
      if (problem) {
        this.report(coming, host.now(), 'error', problem);
        coming.medium.dispose();
        coming = null;
        // The others show it, so this screen keeps what it has until the next turn.
        await sleep(Math.min(RETRY_AFTER, Math.max(TOO_SHORT, turn.end - host.now())), stop);
        continue;
      }
      this.learnLength(coming);
      if (!shown) {
        coming.medium.element.classList.remove('waiting');
        onReady();
      }
      await sleep(turn.start - host.now(), stop);
      if (stop.aborted) break;
      const previous: Synced | null = shown;
      shown = coming;
      coming = null;
      this.isPlaying = true;
      this.playTurn(shown);
      // The time of an item starts with its transition here, or lists of two screens would differ.
      const changed = change(previous, shown.medium, this.zone.transition, stop);
      void changed.then(() => previous?.leave());
      await this.untilNearEnd(shown, slots, anchor);
    }
    this.isPlaying = false;
    coming?.medium.dispose();
    shown?.leave();
  }

  /** Until the next one must get ready. Something that stays the only one has no end. */
  private async untilNearEnd(shown: Synced, slots: Slot[], anchor: number): Promise<void> {
    const { stop, host } = this.setting;
    while (!stop.aborted) {
      const { turn, item } = shown;
      const left = turn.end - host.now();
      if (left > READY_BEFORE) {
        // The clock can have gone back a little since it began.
        const now = Math.max(host.now(), turn.start);
        if (item.kind !== 'video' && this.turnAt(slots, anchor, now)?.slot !== turn.slot) {
          // Its hours are over, or something else has begun.
          turn.end = now;
          return;
        }
      } else if (item.kind !== 'video' && item.kind !== 'layout') {
        const after = this.turnAt(slots, anchor, turn.end);
        if (after?.slot === turn.slot) {
          this.report(shown, turn.start, 'completed', null);
          shown.turn = after;
          continue;
        }
      }
      if (left <= READY_BEFORE) return;
      await sleep(Math.min(LOOK_EVERY, left - READY_BEFORE), stop);
    }
  }

  private turnAt(slots: Slot[], anchor: number, now: number): Turn | null {
    const open = slots.flatMap((slot) => {
      const { item } = slot;
      if (item.kind === 'ad' || !this.isAvailable({ slot, item }, now)) return [];
      const known = item.kind === 'video' ? this.lengths.get(item.url) : undefined;
      return [{ slot, lengthMs: item.durationMs ?? known ?? UNKNOWN_LENGTH }];
    });
    const turn = turnAt(open, anchor, now);
    // Not worth loading for the last moment of its turn.
    const isLate = turn && turn.end - now < TOO_SHORT && now > turn.start;
    return isLate ? turnAt(open, anchor, turn.end) : turn;
  }

  /** The lengths of videos that play as a whole, by their address. */
  private readonly lengths = new Map<string, number>();

  /** Only a video that has its zone for itself has no length in the manifest. */
  private learnLength({ item, medium, turn }: Synced): void {
    if (item.kind !== 'video' || item.durationMs !== null || this.lengths.has(item.url)) return;
    const lengthMs = Math.round(medium.lengthMs?.() ?? 0);
    if (!(lengthMs > 0)) return;
    this.lengths.set(item.url, lengthMs);
    const { anchor, host } = this.setting;
    const real = turnAt([{ slot: turn.slot, lengthMs }], anchor ?? 0, host.now());
    if (real) Object.assign(turn, real);
  }

  private prepareTurn(turn: Turn): Synced {
    const { slot } = turn;
    const { item } = slot;
    if (item.kind === 'ad') throw new Error('There are no advertisements in sync');
    const medium =
      item.kind === 'layout' ? this.prepareLayout(item, turn.start) : this.prepare(item);
    medium.element.classList.add('waiting');
    this.setting.box.append(medium.element);
    const synced: Synced = { slot, item, medium, offer: null, turn, leave: () => undefined };
    synced.leave = () => medium.dispose();
    return synced;
  }

  private playTurn(synced: Synced): void {
    const { host, stop } = this.setting;
    const { medium } = synced;
    const leaving = new AbortController();
    const over = AbortSignal.any([stop, leaving.signal]);
    const startedAt = host.now();
    const work =
      medium.playInSync?.(synced.turn.start, host.now, over) ??
      medium.play(over).then((problem) => sleep(LONGEST_WAIT, over).then(() => problem));
    void work.then((problem) => {
      const { start, end } = synced.turn;
      // Only what people could see from beginning to end is complete.
      const isWhole = startedAt - start < TOO_SHORT && host.now() >= end - TOO_SHORT;
      const result = problem ? 'error' : isWhole ? 'completed' : 'interrupted';
      this.report(synced, Math.max(start, startedAt), result, problem);
    });
    synced.leave = () => {
      leaving.abort();
      medium.dispose();
    };
  }

  // ---- By itself -----------------------------------------------------------------------------

  /**
   * Starts loading the next item that has something to show. Null when nothing has. What is on the
   * screen simply stays when it is its turn again, unless it is a video.
   */
  private async load(shown: Loaded | null): Promise<Loaded | null> {
    const { host, playing, number, stop, box } = this.setting;
    // What is left of this round, and then a complete one.
    let ends = 0;
    for (let looks = 0; ends < 2 && looks < MOST_LOOKS; looks++) {
      const slot = this.sequence.next();
      if (!slot) {
        ends++;
        this.rounds++;
        if (this.isDone) return shown;
        continue;
      }
      const { item: entry, when } = slot;
      if (!this.isOpen(when)) continue;
      const { key } = playing;
      const offer =
        entry.kind === 'ad'
          ? await host.requestAd({ key, zone: number, placementId: entry.placementId })
          : null;
      if (stop.aborted) return null;
      const item = entry.kind === 'ad' ? offer?.item : entry;
      if (!item || !this.isAvailable({ slot, item })) continue;
      const mayStay = item.kind !== 'video' && !offer && shown?.medium.isBroken?.() !== true;
      if (shown?.slot.item === entry && mayStay) return shown;
      const medium = this.prepare(item);
      medium.element.classList.add('waiting');
      box.append(medium.element);
      return { slot, item, medium, offer };
    }
    return null;
  }

  private prepare(item: Loaded['item']): Medium {
    if (item.kind === 'app') {
      const { app, durationMs } = item;
      if (isDrawn(app)) return prepareApp({ app, durationMs }, () => this.momentOf(item));
      // The agent leaves out music here.
      if (isBrowsable(app)) {
        const { pictures } = item;
        const rotation = this.setting.host.rotation();
        return prepareBrowse(
          { app, durationMs },
          { moment: () => this.momentOf(item), pictures, rotation },
        );
      }
      if (!isLive(app)) throw new Error('There is nothing to show');
      return prepareLive(app, durationMs, this.setting.playing.music !== null);
    }
    if (item.kind === 'element') return prepareElement(item);
    if (item.kind === 'layout') return this.prepareLayout(item);
    return prepare(item, this.zone.fit, this.zone.muted);
  }

  private prepareLayout(
    { id, durationMs }: ScreenLayoutItem,
    anchor: number | null = null,
  ): Medium {
    const { playing, host, number, act } = this.setting;
    const layout = playing.content.layouts[id] ?? { canvas: null, zones: [] };
    const ending = new AbortController();
    let show: () => void = () => undefined;
    const go = new Promise<void>((resolve) => (show = resolve));
    const picture = new Picture(layout, {
      ...{ playing, host, go, within: number, act, onEnd: null, anchor },
      stop: AbortSignal.any([this.setting.stop, ending.signal]),
    });
    const element = document.createElement('div');
    element.className = 'layout-item';
    element.append(picture.element);
    return {
      element,
      ready: picture.start().then(() => null),
      play: async (stop) => {
        show();
        await sleep(durationMs, stop);
        return null;
      },
      dispose: () => {
        ending.abort();
        element.remove();
      },
    };
  }

  /** An image, app or layout also ends when its hours are over. A video plays to its end. */
  private async play({ slot, item, medium, offer }: Loaded): Promise<Problem> {
    const { stop } = this.setting;
    if (slot.when.length === 0 || item.kind === 'video' || offer) return medium.play(stop);
    const closing = new AbortController();
    const timer = setInterval(() => {
      if (!this.isOpen(slot.when)) closing.abort();
    }, LOOK_EVERY);
    try {
      return await medium.play(AbortSignal.any([stop, closing.signal]));
    } finally {
      clearInterval(timer);
    }
  }

  private isOpen(when: When[], now = this.setting.host.now()): boolean {
    if (when.length === 0) return true;
    const { host } = this.setting;
    const local = toLocal(new Date(now), host.timezone());
    return when.every((hours) => isRunning(hours, local));
  }

  private momentOf({ appId }: ScreenAppItem, now = this.setting.host.now()): AppMoment {
    const { host } = this.setting;
    return { now, timezone: host.timezone(), data: host.appData(appId) };
  }

  private mayStart(loaded: Loaded): boolean {
    const { offer } = loaded;
    return (!offer || this.setting.host.isCurrent(offer)) && this.isAvailable(loaded);
  }

  /** It can have hours, the weather can be too old, and a countdown can be over. */
  private isAvailable({ slot, item }: Pick<Loaded, 'slot' | 'item'>, now?: number): boolean {
    if (!this.isOpen(slot.when, now)) return false;
    if (item.kind === 'app' && isDrawn(item.app)) {
      return describeApp(item.app, this.momentOf(item, now)) !== null;
    }
    if (item.kind === 'app' && isBrowsable(item.app)) {
      return canBrowse(item.app, this.momentOf(item, now), item.pictures);
    }
    return item.kind !== 'layout' || this.setting.layouts;
  }

  /** Only pictures and videos are in the playback log. An app shows something else every time. */
  private report(
    { item, offer }: Loaded,
    startedAt: number,
    result: PlaybackEvent['result'],
    errorCode: string | null,
  ): void {
    if (!('mediaId' in item)) return;
    const { host, playing } = this.setting;
    const { type: contentType, id: contentId } = playing.content;
    host.report({
      ...{ contentType, contentId, mediaId: item.mediaId },
      startedAt: new Date(startedAt).toISOString(),
      // The clock can be corrected in between.
      endedAt: new Date(Math.max(startedAt, host.now())).toISOString(),
      ...{ result, errorCode },
      ...(offer && { eventId: offer.eventId, ad: offer.ad }),
    });
  }
}

/** Waits no longer than until the stop, and leaves no timer behind. */
async function orStopped<T>(work: Promise<T>, stop: AbortSignal): Promise<T | void> {
  const done = new AbortController();
  const stopped = sleep(LONGEST_WAIT, AbortSignal.any([stop, done.signal]));
  try {
    return await Promise.race([work, stopped]);
  } finally {
    done.abort();
  }
}

/** How something comes, and how what was there leaves. */
const MOVES: Record<Exclude<Transition, 'none'>, [Keyframe[], Keyframe[]]> = {
  fade: [
    [{ opacity: 0 }, { opacity: 1 }],
    [{ opacity: 1 }, { opacity: 0 }],
  ],
  slide: [
    [{ transform: 'translateX(100%)' }, { transform: 'none' }],
    [{ transform: 'none' }, { transform: 'translateX(-100%)' }],
  ],
};

/** Shows the next one. Its time starts after this, so nobody pays for a half visible advertisement. */
async function change(
  shown: Pick<Loaded, 'medium'> | null,
  { element }: Medium,
  transition: Transition,
  stop: AbortSignal,
): Promise<void> {
  element.classList.remove('waiting');
  if (!shown || transition === 'none') return;
  const [enter, leave] = MOVES[transition];
  const timing = { duration: TRANSITION, easing: 'ease-in-out', fill: 'both' } as const;
  shown.medium.element.animate(leave, timing);
  const entering = element.animate(enter, timing);
  await sleep(TRANSITION, stop);
  entering.cancel();
}
