import type { ScreenList } from '@dsignos/player-protocol';
import { describe, expect, it } from 'vitest';
import { flatten, turnAt } from './timeline';

const image = (mediaId: string, when?: never[]) => ({
  ...{ kind: 'image' as const, mediaId, url: `/${mediaId}`, durationMs: 1_000 },
  ...(when && { when }),
});
const list = (...items: ScreenList['items']): ScreenList => ({ items, shuffle: false });
const HOURS = {
  ...{ weekdays: [1], startTime: '09:00', endTime: '17:00' },
  ...{ firstDate: null, lastDate: null },
};

it('puts what is in other playlists in its place, with all limits', () => {
  const inner = list(image('b'), { ...image('c'), when: [HOURS] });
  const outer = list(
    image('a'),
    { kind: 'list', id: 'inner', when: [HOURS] },
    { kind: 'list', id: 'gone' },
  );
  expect(
    flatten(outer, { inner }).map(({ item, when }) => [
      'mediaId' in item && item.mediaId,
      when.length,
    ]),
  ).toEqual([
    ['a', 0],
    ['b', 1],
    ['c', 2],
  ]);
});

describe('the turn', () => {
  const slots = [2_000, 3_000].map((lengthMs, index) => ({
    ...{ lengthMs, slot: { item: image(`${index}`), when: [] } },
  }));
  const at = (now: number, anchor = 0) => {
    const turn = turnAt(slots, anchor, now);
    return turn && [slots.findIndex(({ slot }) => slot === turn.slot), turn.start, turn.end];
  };

  it('follows from the clock alone', () => {
    expect(at(0)).toEqual([0, 0, 2_000]);
    expect(at(1_999)).toEqual([0, 0, 2_000]);
    expect(at(2_000)).toEqual([1, 2_000, 5_000]);
    expect(at(1_000_000_004_999)).toEqual([1, 1_000_000_002_000, 1_000_000_005_000]);
    expect(at(10_500, 10_000)).toEqual([0, 10_000, 12_000]);
    // A clock that was just corrected can be before the start.
    expect(at(9_999, 10_000)).toEqual([1, 7_000, 10_000]);
  });

  it('is nobody without anything to show, or when its length is not known', () => {
    expect(turnAt([], 0, 5)).toBeNull();
    const [first] = slots;
    expect(first && turnAt([{ ...first, lengthMs: NaN }], 0, 5)).toBeNull();
  });
});
