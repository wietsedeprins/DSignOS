import { describe, expect, it } from 'vitest';
import {
  entriesOf,
  listsOf,
  type PlaylistEntry,
  playlistSnapshotSchema,
  savePlaylistItemSchema,
  updatePlaylistSchema,
} from './playlists.js';

const id = (last: number) => `00000000-0000-4000-8000-00000000000${last}`;
const media = (last: number) => ({
  ...{ mediaId: id(last), mimeType: 'image/png' as const, sha256: `${last}`.repeat(64) },
  ...{ sizeBytes: 1, width: 1, height: 1 },
});
const always = { when: [], screenTags: [] };
const hours = {
  ...{ weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '17:00', endTime: '19:00' },
  ...{ firstDate: null, lastDate: null },
};

describe('the lists of a snapshot', () => {
  const entries: PlaylistEntry[] = [
    { type: 'playlist', playlistId: id(1), ...always },
    { type: 'ad', placementId: id(2) },
    { type: 'app', appId: id(3), durationMs: 5_000, ...always },
    { type: 'media', media: media(4), durationMs: 1_000, ...always },
    { type: 'media', media: media(5), durationMs: 2_000, when: [hours], screenTags: [] },
    { type: 'app', appId: id(6), durationMs: 5_000, ...always },
    { type: 'tag', tag: 'kerst', durationMs: null, when: [], screenTags: ['raam'] },
    { type: 'ad', placementId: id(2) },
    { type: 'layout', layoutId: id(7), durationMs: 30_000, ...always },
  ];
  const lists = listsOf(entries);

  it('give back everything in the same order', () => {
    const snapshot = playlistSnapshotSchema.parse({ schemaVersion: 1, ...lists });
    expect(entriesOf(snapshot)).toEqual(entries);
  });

  it('leave a complete playlist for a player that skips `more`', () => {
    const { more, ...known } = lists;
    expect(more).toHaveLength(4);
    expect(entriesOf({ schemaVersion: 1, ...known })).toEqual(
      [1, 2, 3, 5, 7].map((index) => entries[index]),
    );
  });

  it('say nothing about what is not there', () => {
    const [, , , plain] = entries;
    expect(listsOf([plain!])).toEqual({ items: [{ ...media(4), durationMs: 1_000 }] });
  });
});

describe('an item to save', () => {
  it('stores no limit when it may always play', () => {
    const when = { ...hours, startTime: '00:00', endTime: '00:00' };
    expect(savePlaylistItemSchema.parse({ playlistId: id(1), when })).toEqual({
      ...{ playlistId: id(1), when: null, screenTags: [] },
    });
    expect(savePlaylistItemSchema.parse({ tag: ' Kerst ', when: hours })).toMatchObject({
      ...{ tag: 'kerst', when: hours, durationMs: null },
    });
  });

  it('refuses dates in the wrong order and too many tags', () => {
    const when = { ...hours, firstDate: '2027-01-02', lastDate: '2027-01-01' };
    expect(savePlaylistItemSchema.safeParse({ mediaId: id(1), when }).success).toBe(false);
    const items = Array.from({ length: 11 }, (_, index) => ({ tag: `t${index}` }));
    expect(updatePlaylistSchema.safeParse({ items }).success).toBe(false);
  });
});
