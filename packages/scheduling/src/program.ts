import { occurrences, type Rule, type Span } from './recurrence.js';

/** From strong to weak. A stronger level always wins, whatever the priority. */
export const LEVELS = ['emergency', 'takeover', 'scheduled', 'default', 'fallback'] as const;
export type Level = (typeof LEVELS)[number];

export interface Candidate {
  id: string;
  level: Level;
  /** Within one level, the highest wins. */
  priority: number;
  createdAt: Date;
  /** Null when it is always available. */
  rule: Rule | null;
}

/**
 * Sorts the winner first: level, then priority, then the newest. The id settles what is left, so
 * that the API and every player always agree.
 */
export function byPrecedence(a: Candidate, b: Candidate): number {
  return (
    LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level) ||
    b.priority - a.priority ||
    b.createdAt.getTime() - a.createdAt.getTime() ||
    (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
  );
}

export interface Segment<T> {
  start: Date;
  end: Date;
  /** Null when there is nothing to show. */
  candidate: T | null;
}

/** What plays from `from` to `to`, without gaps and in order. */
export function program<T extends Candidate>(
  candidates: readonly T[],
  from: Date,
  to: Date,
): Segment<T>[] {
  const ranked = [...candidates].sort(byPrecedence);
  const changes = new Map<number, { starts: number[]; ends: number[] }>();
  const at = (time: number) => {
    let change = changes.get(time);
    if (!change) changes.set(time, (change = { starts: [], ends: [] }));
    return change;
  };
  at(from.getTime());
  ranked.forEach(({ rule }, rank) => {
    const always: Span = { start: from, end: null };
    for (const { start, end } of rule ? occurrences(rule, from, to) : [always]) {
      at(Math.max(start.getTime(), from.getTime())).starts.push(rank);
      if (end && end < to) at(end.getTime()).ends.push(rank);
    }
  });

  const active = new Set<number>();
  const segments: Segment<T>[] = [];
  for (const [time, { starts, ends }] of [...changes].sort(([a], [b]) => a - b)) {
    // Ends first: something that repeats without a pause ends and starts at the same moment.
    for (const rank of ends) active.delete(rank);
    for (const rank of starts) active.add(rank);
    const candidate = ranked[Math.min(...active)] ?? null;
    const previous = segments.at(-1);
    if (previous) {
      if (previous.candidate === candidate) continue;
      previous.end = new Date(time);
    }
    segments.push({ start: new Date(time), end: to, candidate });
  }
  return segments;
}
