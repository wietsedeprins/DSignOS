/** Small differences are the time that an answer takes, and do no harm. */
const TOLERANCE = 30_000;
/** Screens in sync ask the time this often in a row, and use the fastest answer. */
const QUESTIONS = 6;
/** Nobody sees less than this. Every change goes to the page. */
const NOTICEABLE = 4;

/**
 * The time according to the server. A Raspberry Pi without a battery can start with an old time,
 * and some networks block the usual way to correct it.
 */
export class Clock {
  private rough = 0;
  /** What to add to the time since this program started. Null unless screens play in sync. */
  private precise: number | null = null;
  private told = 0;

  /** What to add to the clock of this device. */
  get offsetMs(): number {
    if (this.precise === null) return this.rough;
    // The clock of the device can be corrected in the meantime. The other one never jumps.
    const offset = this.precise + performance.now() - Date.now();
    if (Math.abs(offset - this.told) >= NOTICEABLE) this.told = Math.round(offset);
    return this.told;
  }

  get isPrecise(): boolean {
    return this.precise !== null;
  }

  now(): number {
    return Date.now() + this.offsetMs;
  }

  /** Reads the Date header of an answer. */
  learn(header: string | null): void {
    const time = Date.parse(header ?? '');
    if (Number.isNaN(time)) return;
    const difference = time - Date.now();
    this.rough = Math.abs(difference) > TOLERANCE ? difference : 0;
    if (Math.abs(time - this.now()) > TOLERANCE) this.precise = null;
  }

  /** Finds the time to a few milliseconds. The way there and back are taken to be as long. */
  async tune(ask: () => Promise<number>): Promise<void> {
    let best = { took: Infinity, offset: 0 };
    for (let question = 0; question < QUESTIONS; question++) {
      const before = performance.now();
      const time = await ask();
      const after = performance.now();
      const took = after - before;
      if (took < best.took) best = { took, offset: time - (before + after) / 2 };
    }
    this.precise = best.offset;
  }

  /** Goes back to the clock of the device, which is good enough for one screen by itself. */
  relax(): void {
    this.precise = null;
  }
}
