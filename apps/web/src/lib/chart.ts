export interface ChartPoint {
  /** Milliseconds since 1970. */
  at: number;
  value: number | null;
}
type Known = { at: number; value: number };

const HOUR = 3_600_000;

/** Runs of points without a gap. A line through a gap would suggest that there were measurements. */
export function segments(points: ChartPoint[], stepMs: number): Known[][] {
  const runs: Known[][] = [];
  let previous = -Infinity;
  for (const { at, value } of points) {
    if (value === null) continue;
    if (at - previous > stepMs * 1.5) runs.push([]);
    runs.at(-1)?.push({ at, value });
    previous = at;
  }
  return runs;
}

/** Round numbers around these values, for the lines of the grid. */
export function valueTicks(values: number[]): number[] {
  const low = Math.min(...values);
  const high = Math.max(...values);
  // A flat line belongs in the middle, not on an edge.
  const spread = Math.max(high - low, Math.abs(high) * 0.05, 1);
  const rough = spread / 2;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = power * ([1, 2, 5, 10].find((it) => it * power >= rough) ?? 10);
  const first = Math.floor(low / step) - (low === high ? 1 : 0);
  const last = Math.max(Math.ceil(high / step), Math.floor(high / step) + (low === high ? 1 : 0));
  return Array.from({ length: last - first + 1 }, (_, i) =>
    Number(((first + i) * step).toPrecision(12)),
  );
}

/** Whole hours or midnights in the time of the reader, at most about six. */
export function timeTicks(from: number, to: number): { at: number; label: string }[] {
  // The first step begins a little before the period does.
  const hours = Math.floor((to - from) / HOUR);
  const everyHours =
    hours <= 24 ? 6 : hours <= 168 ? 24 : 24 * Math.max(6, Math.ceil(hours / 24 / 6));
  const next = new Date(from);
  next.setHours(hours <= 24 ? next.getHours() + 1 : 24, 0, 0, 0);
  while (hours <= 24 && next.getHours() % everyHours !== 0) next.setHours(next.getHours() + 1);
  const ticks = [];
  while (next.getTime() < to) {
    ticks.push({
      at: next.getTime(),
      label:
        hours <= 24
          ? next.toLocaleTimeString('nl-BE', { hour: '2-digit', minute: '2-digit' })
          : next.toLocaleDateString('nl-BE', { day: 'numeric', month: 'numeric' }),
    });
    // By the calendar, so that a change to summer time does not move the rest.
    next.setHours(next.getHours() + everyHours);
  }
  return ticks;
}

/** The point that is closest in time. */
export function nearest(points: Known[], at: number): Known | undefined {
  return points.reduce<Known | undefined>(
    (best, point) => (best && Math.abs(best.at - at) <= Math.abs(point.at - at) ? best : point),
    undefined,
  );
}
