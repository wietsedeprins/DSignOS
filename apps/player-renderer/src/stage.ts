import { type AppMoment, describeApp } from '@dsignos/app-views';
import type { AppData, PlaybackEvent } from '@dsignos/contracts';
import type {
  AdOffer,
  AdRequest,
  ScreenAppItem,
  ScreenContent,
  ScreenItem,
  ScreenState,
  ScreenZone,
} from '@dsignos/player-protocol';
import { type Medium, prepare, prepareApp, sleep } from './media';

/** New content takes over when it is ready, but does not wait longer than this. */
const PREPARE_LIMIT = 5_000;
const RETRY_AFTER = 5_000;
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
  index: number;
  item: ScreenItem | ScreenAppItem;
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
  private readonly canvas = document.createElement('div');
  private readonly stopping = new AbortController();
  private readonly zones: ZonePlayer[];

  constructor(
    { key, content }: Playing,
    box: HTMLElement,
    host: StageHost,
    /** Stays visible until this one is ready. */
    private previous: Scene | null,
  ) {
    this.key = key;
    this.canvas.className = 'canvas';
    this.canvas.style.visibility = 'hidden';
    placeCanvas(this.canvas, content);
    const size = content.canvas ?? { width: 1, height: 1 };
    this.zones = content.zones.map((zone, index) => {
      const element = document.createElement('div');
      element.className = 'zone';
      element.style.left = `${(zone.x / size.width) * 100}%`;
      element.style.top = `${(zone.y / size.height) * 100}%`;
      element.style.width = `${(zone.width / size.width) * 100}%`;
      element.style.height = `${(zone.height / size.height) * 100}%`;
      this.canvas.append(element);
      return new ZonePlayer(
        { key, zone: index },
        zone,
        content,
        element,
        host,
        this.stopping.signal,
      );
    });
    box.append(this.canvas);
  }

  get isPlaying(): boolean {
    return this.zones.some((zone) => zone.isPlaying);
  }

  start(): void {
    const ready = Promise.all(this.zones.map((zone) => zone.start()));
    void Promise.race([ready, sleep(PREPARE_LIMIT, this.stopping.signal)]).then(() => {
      if (this.stopping.signal.aborted) return;
      this.canvas.style.visibility = 'visible';
      this.previous?.stop();
      this.previous = null;
    });
  }

  stop(): void {
    this.previous?.stop();
    this.previous = null;
    this.stopping.abort();
    this.canvas.remove();
  }
}

function placeCanvas(element: HTMLElement, { canvas }: ScreenContent): void {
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

  constructor(
    private readonly place: Pick<AdRequest, 'key' | 'zone'>,
    private readonly zone: ScreenZone,
    private readonly content: ScreenContent,
    private readonly box: HTMLElement,
    private readonly host: StageHost,
    private readonly stop: AbortSignal,
  ) {}

  /** Resolves when there is something to see. */
  start(): Promise<void> {
    return new Promise((resolve) => void this.runItems(this.zone.items, resolve));
  }

  private async runItems(items: ScreenZone['items'], onVisible: () => void): Promise<void> {
    const { stop } = this;
    let visible: Medium | null = null;
    let shown: Loaded['item'] | null = null;
    let next = this.load(items, 0);
    let failures = 0;
    while (!stop.aborted) {
      let loaded = await next;
      if (loaded?.offer && !this.host.isCurrent(loaded.offer)) {
        // Its hours are over, or it was withdrawn while the previous item played.
        loaded.medium.dispose();
        loaded = await this.load(items, loaded.index);
      }
      if (!loaded) {
        // An app that has nothing to say any more must not stay. The other zones need not wait.
        if (shown?.kind === 'app') {
          visible?.dispose();
          visible = shown = null;
        }
        this.isPlaying = visible !== null;
        onVisible();
        await sleep(RETRY_AFTER, stop);
        next = this.load(items, 0);
        continue;
      }
      const { index, medium } = loaded;
      const problem = await Promise.race([medium.ready, sleep(LONGEST_WAIT, stop)]);
      if (stop.aborted) {
        medium.dispose();
        break;
      }
      let startedAt = this.host.now();
      if (problem) {
        this.report(loaded, startedAt, 'error', problem);
        medium.dispose();
        failures++;
        // When nothing works, try quietly instead of as fast as possible.
        if (failures >= items.length) {
          this.isPlaying = false;
          await sleep(RETRY_AFTER, stop);
        }
        next = this.load(items, index + 1);
        continue;
      }
      failures = 0;
      medium.element.classList.remove('waiting');
      visible?.dispose();
      visible = medium;
      shown = loaded.item;
      this.isPlaying = true;
      onVisible();

      const stays = items.length === 1 && loaded.item.kind !== 'video';
      if (!stays) next = this.load(items, index + 1);
      do {
        startedAt = this.host.now();
        const problem = await medium.play(stop);
        const result = problem ? 'error' : stop.aborted ? 'interrupted' : 'completed';
        this.report(loaded, startedAt, result, problem);
      } while (stays && !stop.aborted && this.hasContent(loaded.item));
      if (stays) next = this.load(items, 0);
    }
    this.isPlaying = false;
    void next.then((loaded) => loaded?.medium.dispose());
    visible?.dispose();
  }

  /** Starts loading the first item from `from` on that has something to show. Null without any. */
  private async load(items: ScreenZone['items'], from: number): Promise<Loaded | null> {
    for (let index = from; index < from + items.length; index++) {
      const slot = items[index % items.length];
      if (!slot) return null;
      const offer =
        slot.kind === 'ad'
          ? await this.host.requestAd({ ...this.place, placementId: slot.placementId })
          : null;
      if (this.stop.aborted) return null;
      const item = slot.kind === 'ad' ? offer?.item : slot;
      if (!item || !this.hasContent(item)) continue;
      const medium =
        item.kind === 'app'
          ? prepareApp(item, () => this.momentOf(item))
          : prepare(item, this.zone.fit, this.zone.muted);
      medium.element.classList.add('waiting');
      this.box.append(medium.element);
      return { index, item, medium, offer };
    }
    return null;
  }

  private momentOf({ appId }: ScreenAppItem): AppMoment {
    return {
      now: this.host.now(),
      timezone: this.host.timezone(),
      data: this.host.appData(appId),
    };
  }

  /** The weather can be too old, and a countdown can be over. */
  private hasContent(item: ScreenItem | ScreenAppItem): boolean {
    return item.kind !== 'app' || describeApp(item.app, this.momentOf(item)) !== null;
  }

  /** Only files are in the playback log. An app shows something else every time. */
  private report(
    { item, offer }: Loaded,
    startedAt: number,
    result: PlaybackEvent['result'],
    errorCode: string | null,
  ): void {
    if (item.kind === 'app') return;
    const { mediaId } = item;
    this.host.report({
      ...{ contentType: this.content.type, contentId: this.content.id, mediaId },
      startedAt: new Date(startedAt).toISOString(),
      // The clock can be corrected in between.
      endedAt: new Date(Math.max(startedAt, this.host.now())).toISOString(),
      ...{ result, errorCode },
      ...(offer && { eventId: offer.eventId, ad: offer.ad }),
    });
  }
}
