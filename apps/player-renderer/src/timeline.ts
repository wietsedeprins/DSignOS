import type { When } from '@dsignos/contracts';
import type { ScreenList } from '@dsignos/player-protocol';
import type { Slot } from './sequence';

/** One turn of an item, by the clock that screens share. */
export interface Turn {
  slot: Slot;
  start: number;
  end: number;
}

/** Everything in a playlist and in what is in it, in order. In sync there is no shuffle. */
export function flatten(
  list: ScreenList,
  lists: Readonly<Record<string, ScreenList>>,
  outer: When[] = [],
): Slot[] {
  return list.items.flatMap((item): Slot[] => {
    const when = [...outer, ...(('when' in item && item.when) || [])];
    if (item.kind !== 'list') return [{ item, when }];
    const inner = lists[item.id];
    return inner ? flatten(inner, lists, when) : [];
  });
}

/**
 * What has its turn at this moment, when the round goes on without end since `anchor`. Every screen
 * with the same items and the same clock finds the same answer, also one that was just switched on.
 */
export function turnAt(
  slots: { slot: Slot; lengthMs: number }[],
  anchor: number,
  now: number,
): Turn | null {
  const total = slots.reduce((sum, { lengthMs }) => sum + lengthMs, 0);
  if (!(total > 0) || !Number.isFinite(total)) return null;
  const position = (((now - anchor) % total) + total) % total;
  let start = now - position;
  for (const { slot, lengthMs } of slots) {
    if (now < start + lengthMs) return { slot, start, end: start + lengthMs };
    start += lengthMs;
  }
  // Only by rounding, at the very end of a round.
  const [first] = slots;
  return first ? { slot: first.slot, start, end: start + first.lengthMs } : null;
}
