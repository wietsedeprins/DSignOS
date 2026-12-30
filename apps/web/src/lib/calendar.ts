import type { CalendarEntry } from '@dsignos/contracts';
import { addDays, toLocal, weekdayOf } from '@dsignos/scheduling';

const DAY_MINUTES = 24 * 60;

/** The part of an entry that falls on one day, and where to draw it. */
export interface Block {
  entry: CalendarEntry;
  /** Minutes on the clock since midnight. */
  from: number;
  to: number;
  /** Entries at the same time stand next to each other: this is column `lane` of `lanes`. */
  lane: number;
  lanes: number;
}

export const mondayOf = (date: string): string => addDays(date, 1 - weekdayOf(date));

const minutesOf = (local: string) => Number(local.slice(11, 13)) * 60 + Number(local.slice(14, 16));

/** Everything on one day, in the clock time of the given timezone. */
export function blocksOf(entries: CalendarEntry[], date: string, timezone: string): Block[] {
  const blocks: Block[] = [];
  for (const entry of entries) {
    const start = toLocal(new Date(entry.startsAt), timezone);
    const end = entry.endsAt === null ? null : toLocal(new Date(entry.endsAt), timezone);
    const from = start.slice(0, 10) < date ? 0 : minutesOf(start);
    const to = end === null || end.slice(0, 10) > date ? DAY_MINUTES : minutesOf(end);
    const elsewhere = start.slice(0, 10) > date || (end !== null && end.slice(0, 10) < date);
    if (!elsewhere && from < to) blocks.push({ entry, from, to, lane: 0, lanes: 1 });
  }
  blocks.sort((a, b) => a.from - b.from || b.to - a.to);

  let cluster: Block[] = [];
  let clusterEnd = 0;
  const finish = () => {
    const lanes = Math.max(0, ...cluster.map(({ lane }) => lane)) + 1;
    for (const block of cluster) block.lanes = lanes;
    cluster = [];
  };
  for (const block of blocks) {
    if (block.from >= clusterEnd) finish();
    const taken = new Set(cluster.filter(({ to }) => to > block.from).map(({ lane }) => lane));
    while (taken.has(block.lane)) block.lane++;
    cluster.push(block);
    clusterEnd = Math.max(clusterEnd, block.to);
  }
  finish();
  return blocks;
}

/** "17:30" for 1050 minutes since midnight. */
export const clock = (minutes: number): string =>
  [Math.floor(minutes / 60), minutes % 60].map((part) => `${part}`.padStart(2, '0')).join(':');

/** Which hours to draw: those of an ordinary day, and more when something is earlier or later. */
export function hoursFor(blocks: Pick<Block, 'from' | 'to'>[]): { first: number; last: number } {
  const first = Math.min(7, ...blocks.map(({ from }) => Math.floor(from / 60)));
  const last = Math.max(23, ...blocks.map(({ to }) => Math.ceil(to / 60)));
  return { first, last };
}

/** What is planned on the day of `now`, which is a local time, and whether it is on at that moment. */
export function planOf(entries: CalendarEntry[], now: string, timezone: string) {
  const minutes = minutesOf(now);
  return blocksOf(entries, now.slice(0, 10), timezone).map(({ entry, from, to }) => ({
    ...{ entry, from, to },
    now: from <= minutes && minutes < to,
  }));
}
