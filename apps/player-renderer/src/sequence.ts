import type { When } from '@dsignos/contracts';
import type {
  ScreenAdSlot,
  ScreenAppItem,
  ScreenEntry,
  ScreenItem,
  ScreenLayoutItem,
  ScreenList,
} from '@dsignos/player-protocol';

/** Something that gets its turn in a zone. */
export interface Slot {
  item: ScreenItem | ScreenAppItem | ScreenAdSlot | ScreenLayoutItem;
  /** Its own limits, and those of the playlists that it is in. */
  when: When[];
}

/** Goes round a playlist and everything in it, one item at a time. */
export class Sequence {
  private round: Iterator<Slot, void>;
  /** What came last, so that a shuffled playlist does not begin with it again. */
  private readonly last = new Map<ScreenList, ScreenEntry>();

  constructor(
    private readonly list: ScreenList,
    private readonly lists: Readonly<Record<string, ScreenList>>,
    /** Whether something with these limits may be shown now. */
    private readonly isOpen: (when: When[]) => boolean,
    private readonly random: () => number = Math.random,
  ) {
    this.round = this.walk(list, []);
  }

  /** Null at the end of a round. After that it begins again. */
  next(): Slot | null {
    const { value } = this.round.next();
    if (value) return value;
    this.round = this.walk(this.list, []);
    return null;
  }

  private *walk(list: ScreenList, outer: When[]): Generator<Slot, void> {
    for (const item of this.inOrder(list)) {
      const when = [...outer, ...(('when' in item && item.when) || [])];
      if (item.kind !== 'list') {
        yield { item, when };
        continue;
      }
      const inner = this.lists[item.id];
      if (inner && this.isOpen(when)) yield* this.walk(inner, when);
    }
  }

  private inOrder(list: ScreenList): ScreenEntry[] {
    if (!list.shuffle) return list.items;
    const mixed = list.items.filter(({ kind }) => kind !== 'ad');
    for (let index = mixed.length - 1; index > 0; index--) {
      swap(mixed, index, Math.floor(this.random() * (index + 1)));
    }
    if (mixed.length > 1 && mixed[0] === this.last.get(list)) {
      swap(mixed, 0, 1 + Math.floor(this.random() * (mixed.length - 1)));
    }
    const end = mixed.at(-1);
    if (end) this.last.set(list, end);
    // An advertiser was promised a place, not a chance.
    return list.items.map((item) => (item.kind === 'ad' ? item : (mixed.shift() ?? item)));
  }
}

function swap<T>(items: T[], a: number, b: number): void {
  const [first, second] = [items[a], items[b]];
  if (first === undefined || second === undefined) return;
  [items[a], items[b]] = [second, first];
}
