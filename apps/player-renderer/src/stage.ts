import { type AppMoment, describeApp } from '@dsignos/app-views';
import {
  type AppData,
  isDrawn,
  isLive,
  type PlaybackEvent,
  type Transition,
  type When,
} from '@dsignos/contracts';
import type {
  AdOffer,
  AdRequest,
  ScreenAppItem,
  ScreenCanvas,
  ScreenElementItem,
  ScreenItem,
  ScreenLayoutItem,
  ScreenState,
  ScreenZone,
} from '@dsignos/player-protocol';
import { isRunning, toLocal } from '@dsignos/scheduling';
import { prepareLive } from './live';
import { type Medium, prepare, prepareApp, prepareElement, type Problem, sleep } from './media';
import { Sequence, type Slot } from './sequence';

/** New content takes over when it is ready, but does not wait longer than this. */
const PREPARE_LIMIT = 5_000;
const RETRY_AFTER = 5_000;
/** How often to look whether the hours of what is shown are over. */
const LOOK_EVERY = 1_000;
const TRANSITION = 600;
/** Gives the page a breath in a very large playlist without anything to show. */
const MOST_LOOKS = 10_000;
/** More than a layout can have, to give zones within a zone a number of their own. */
const ZONES_WITHIN = 100;
/** The longest time that a timer can wait. */
const LONGEST_WAIT = 2 ** 31 - 1;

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
}

/** Something that has its turn, loading or loaded. */
interface Loaded {
  slot: Slot;
  item: ScreenItem | ScreenAppItem | ScreenElementItem | ScreenLayoutItem;
  medium: Medium;
  offer: AdOffer | null;
}

type Playing = NonNullable<ScreenState['playing']>;

/** Shows one playlist or layout, and replaces it without a black moment in between. */
export class Stage {
  private current: Scene | null = null;

  constructor(
    private readonly box: HTMLElement,
    private readonly host: StageHost,
  ) {}

  show(playing: Playing | null): void {
    if (playing?.key === this.current?.key) return;
    const previous = this.current;
    if (!playing) {
      this.current = null;
      previous?.stop();
      return;
    }
    const scene = new Scene(playing, this.box, this.host, previous);
    this.current = scene;
    scene.start();
  }

  get isPlaying(): boolean {
    return this.current?.isPlaying ?? false;
  }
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
  ) {
    this.key = playing.key;
    const stop = this.stopping.signal;
    this.picture = new Picture(playing.content, { playing, host, stop, go: Promise.resolve() });
    this.picture.element.style.visibility = 'hidden';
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
}

/** A canvas with its zones: the whole screen, or a layout that has its turn in a playlist. */
class Picture {
  readonly element = document.createElement('div');
  private readonly zones: ZonePlayer[];

  constructor(
    { canvas, zones }: ScreenCanvas,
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
    return new Promise((resolve) => void this.run(resolve));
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
      if (!isLive(app)) throw new Error('There is nothing to show');
      return prepareLive(app, durationMs, this.setting.playing.music !== null);
    }
    if (item.kind === 'element') return prepareElement(item);
    if (item.kind === 'layout') return this.prepareLayout(item);
    return prepare(item, this.zone.fit, this.zone.muted);
  }

  private prepareLayout({ id, durationMs }: ScreenLayoutItem): Medium {
    const { playing, host, number } = this.setting;
    const layout = playing.content.layouts[id] ?? { canvas: null, zones: [] };
    const ending = new AbortController();
    let show: () => void = () => undefined;
    const go = new Promise<void>((resolve) => (show = resolve));
    const picture = new Picture(layout, {
      ...{ playing, host, go, within: number },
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

  private isOpen(when: When[]): boolean {
    if (when.length === 0) return true;
    const { host } = this.setting;
    const local = toLocal(new Date(host.now()), host.timezone());
    return when.every((hours) => isRunning(hours, local));
  }

  private momentOf({ appId }: ScreenAppItem): AppMoment {
    const { host } = this.setting;
    return { now: host.now(), timezone: host.timezone(), data: host.appData(appId) };
  }

  private mayStart(loaded: Loaded): boolean {
    const { offer } = loaded;
    return (!offer || this.setting.host.isCurrent(offer)) && this.isAvailable(loaded);
  }

  /** It can have hours, the weather can be too old, and a countdown can be over. */
  private isAvailable({ slot, item }: Pick<Loaded, 'slot' | 'item'>): boolean {
    if (!this.isOpen(slot.when)) return false;
    if (item.kind === 'app' && isDrawn(item.app)) {
      return describeApp(item.app, this.momentOf(item)) !== null;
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
  shown: Loaded | null,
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
