/** Small differences are the time that an answer takes, and do no harm. */
const TOLERANCE = 30_000;

/**
 * The time according to the server. A Raspberry Pi without a battery can start with an old time,
 * and some networks block the usual way to correct it.
 */
export class Clock {
  offsetMs = 0;

  now(): number {
    return Date.now() + this.offsetMs;
  }

  /** Reads the Date header of an answer. */
  learn(header: string | null): void {
    const difference = Date.parse(header ?? '') - Date.now();
    if (Number.isNaN(difference)) return;
    this.offsetMs = Math.abs(difference) > TOLERANCE ? difference : 0;
  }
}
