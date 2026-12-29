import type { ScreenEntry, ScreenList } from '@dsignos/player-protocol';
import { describe, expect, it } from 'vitest';
import { Sequence, type Slot } from './sequence';

const image = (mediaId: string): ScreenEntry => ({
  ...{ kind: 'image', mediaId, url: `/media/${mediaId}`, durationMs: 1_000 },
});
const ad: ScreenEntry = { kind: 'ad', placementId: 'ad' };
const evening = {
  ...{ weekdays: [1], startTime: '17:00', endTime: '19:00', firstDate: null, lastDate: null },
};
const list = (items: ScreenEntry[], shuffle = false): ScreenList => ({ items, shuffle });
const nameOf = (slot: Slot | null) =>
  slot && ('mediaId' in slot.item ? slot.item.mediaId : slot.item.kind);

/** The next rounds, each as the names of what came by. */
function rounds(sequence: Sequence, count: number): string[] {
  return Array.from({ length: count }, () => {
    const names: string[] = [];
    for (let slot = sequence.next(); slot; slot = sequence.next()) names.push(nameOf(slot) ?? '');
    return names.join(' ');
  });
}

/** The same numbers every time, so that a failure can be repeated. */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 16_807) % 2_147_483_647) / 2_147_483_647;
}

describe('going round', () => {
  it('goes through playlists within playlists, and starts again', () => {
    const lists = {
      inner: list([image('b'), { kind: 'list', id: 'deep' }]),
      deep: list([image('c'), ad]),
    };
    const outer = list([image('a'), { kind: 'list', id: 'inner' }, image('d')]);
    const sequence = new Sequence(outer, lists, () => true);
    expect(rounds(sequence, 2)).toEqual(['a b c ad d', 'a b c ad d']);
  });

  it('passes a playlist that is closed, and tells the limits of what is in an open one', () => {
    const lists = { inner: list([{ ...image('b'), when: [evening] } as ScreenEntry]) };
    const morning = { ...evening, startTime: '07:00' };
    const outer = list([{ kind: 'list', id: 'inner', when: [morning] }, image('c')]);
    let open = false;
    const sequence = new Sequence(outer, lists, (when) => when.length === 0 || open);
    expect(rounds(sequence, 1)).toEqual(['c']);
    open = true;
    expect(sequence.next()?.when).toEqual([morning, evening]);
  });

  it('ends at once when there is nothing', () => {
    const sequence = new Sequence(list([{ kind: 'list', id: 'gone' }]), {}, () => true);
    expect([sequence.next(), sequence.next()]).toEqual([null, null]);
  });
});

describe('shuffling', () => {
  const names = ['a', 'b', 'c', 'd'];

  it('shows everything once in every round, and never the same twice in a row', () => {
    const sequence = new Sequence(list(names.map(image), true), {}, () => true, randomFrom(7));
    const found = rounds(sequence, 200);
    expect(new Set(found).size).toBeGreaterThan(20);
    for (const round of found) expect(round.split(' ').sort()).toEqual(names);
    const all = found.join(' ').split(' ');
    expect(all.filter((name, index) => name === all[index - 1])).toEqual([]);
  });

  it('leaves the places for advertisements where they are', () => {
    const items = [image('a'), ad, image('b'), image('c'), ad];
    const sequence = new Sequence(list(items, true), {}, () => true, randomFrom(3));
    for (const round of rounds(sequence, 20)) expect(round).toMatch(/^\w ad \w \w ad$/);
  });
});
