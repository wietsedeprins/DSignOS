import type { PlaybackEvent } from '@dsignos/contracts';
import type { ScreenContent, ScreenItem, ScreenState, ScreenZone } from '@dsignos/player-protocol';
import { type Medium, prepare, sleep } from './media';

/** New content takes over when it is ready, but does not wait longer than this. */
const PREPARE_LIMIT = 5_000;
const RETRY_AFTER = 5_000;
/** The longest time that a timer can wait. */
const LONGEST_WAIT = 2 ** 31 - 1;

export interface StageHost {
  /** The time according to the server. */
  now: () => number;
  timezone: () => string;
  report: (event: Omit<PlaybackEvent, 'eventId' | 'manifestVersion'>) => void;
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
    this.zones = content.zones.map((zone) => {
      const element = document.createElement('div');
      element.className = 'zone';
      element.style.left = `${(zone.x / size.width) * 100}%`;
      element.style.top = `${(zone.y / size.height) * 100}%`;
      element.style.width = `${(zone.width / size.width) * 100}%`;
      element.style.height = `${(zone.height / size.height) * 100}%`;
      this.canvas.append(element);
      return new ZonePlayer(zone, content, element, host, this.stopping.signal);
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
    private readonly zone: ScreenZone,
    private readonly content: ScreenContent,
    private readonly box: HTMLElement,
    private readonly host: StageHost,
    private readonly stop: AbortSignal,
  ) {}

  /** Resolves when there is something to see. */
  start(): Promise<void> {
    const { content } = this.zone;
    if (content.type === 'clock') {
      this.runClock();
      return Promise.resolve();
    }
    return new Promise((resolve) => void this.runItems(content.items, resolve));
  }

  private runClock(): void {
    const clock = document.createElement('time');
    clock.className = 'clock';
    this.box.append(clock);
    this.isPlaying = true;
    const update = () => {
      const now = this.host.now();
      const timeZone = this.host.timezone();
      const text = new Date(now).toLocaleTimeString('nl-BE', { timeStyle: 'short', timeZone });
      if (clock.textContent !== text) clock.textContent = text;
    };
    update();
    const timer = setInterval(update, 1_000);
    this.stop.addEventListener('abort', () => clearInterval(timer));
  }

  private async runItems(items: ScreenItem[], onVisible: () => void): Promise<void> {
    const { stop } = this;
    const load = (index: number): { item: ScreenItem; medium: Medium } | null => {
      const item = items[index % items.length];
      if (!item) return null;
      const medium = prepare(item, this.zone.fit, this.zone.muted);
      medium.element.classList.add('waiting');
      this.box.append(medium.element);
      return { item, medium };
    };

    let visible: Medium | null = null;
    let next = load(0);
    let failures = 0;
    for (let index = 0; next && !stop.aborted;) {
      const { item, medium } = next;
      const problem = await Promise.race([medium.ready, sleep(LONGEST_WAIT, stop)]);
      if (stop.aborted) break;
      let startedAt = this.host.now();
      if (problem) {
        this.report(item, startedAt, 'error', problem);
        medium.dispose();
        failures++;
        // When nothing works, try quietly instead of as fast as possible.
        if (failures >= items.length) {
          this.isPlaying = false;
          await sleep(RETRY_AFTER, stop);
        }
        next = load(++index);
        continue;
      }
      failures = 0;
      medium.element.classList.remove('waiting');
      visible?.dispose();
      visible = medium;
      this.isPlaying = true;
      onVisible();

      const stays = items.length === 1 && item.kind === 'image';
      next = stays ? null : load(++index);
      do {
        startedAt = this.host.now();
        const problem = await medium.play(stop);
        const result = problem ? 'error' : stop.aborted ? 'interrupted' : 'completed';
        this.report(item, startedAt, result, problem);
      } while (stays && !stop.aborted);
    }
    this.isPlaying = false;
    next?.medium.dispose();
    visible?.dispose();
  }

  private report(
    { mediaId }: ScreenItem,
    startedAt: number,
    result: PlaybackEvent['result'],
    errorCode: string | null,
  ): void {
    this.host.report({
      ...{ contentType: this.content.type, contentId: this.content.id, mediaId },
      startedAt: new Date(startedAt).toISOString(),
      // The clock can be corrected in between.
      endedAt: new Date(Math.max(startedAt, this.host.now())).toISOString(),
      ...{ result, errorCode },
    });
  }
}
