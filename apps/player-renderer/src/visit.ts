import type { Playing } from './stage';

export interface Page {
  playing: Playing;
  /** Without a touch for this long, the visit is over. Null for what ends by itself. */
  idleMs: number | null;
}

/** Enough to find the way back, also for somebody who goes round and round. */
const MOST_PAGES = 20;

/** What somebody at the screen has opened, or a button or sensor. */
export class Visit {
  private readonly pages: Page[] = [];
  private touchedAt = performance.now();
  private opened = 0;

  constructor(
    /** Null when somebody touched the screen. */
    readonly triggerId: string | null,
  ) {}

  get page(): Page | null {
    return this.pages.at(-1) ?? null;
  }

  /** Nobody has touched anything since it began. */
  get isFirst(): boolean {
    return this.opened === 1;
  }

  get isOver(): boolean {
    const { idleMs = null } = this.page ?? {};
    return idleMs !== null && performance.now() - this.touchedAt > idleMs;
  }

  touch(): void {
    this.touchedAt = performance.now();
  }

  open(page: Page): void {
    this.opened++;
    this.touch();
    this.pages.push(page);
    if (this.pages.length > MOST_PAGES) this.pages.shift();
  }

  /** False when there is nothing to go back to but what is planned. */
  back(): boolean {
    this.touch();
    this.pages.pop();
    return this.pages.length > 0;
  }
}
