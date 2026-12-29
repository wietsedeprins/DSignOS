import { expect, it } from 'vitest';
import { folderOptions, foldersIn, pathTo, possibleParents } from './folders';

const folder = (id: string, parentId: string | null) => ({
  ...{ id, name: `Map ${id}`, parentId, mediaCount: 0 },
});
const all = [folder('10', '1'), folder('2', '1'), folder('1', null), folder('3', '2')];

it('knows what is in what', () => {
  expect(pathTo(all, '3').map(({ id }) => id)).toEqual(['1', '2', '3']);
  expect(pathTo(all, null)).toEqual([]);
  expect(foldersIn(all, '1').map(({ id }) => id)).toEqual(['2', '10']);
  expect(folderOptions(all).map(({ label }) => label)).toEqual([
    ...['Map 1', 'Map 1 / Map 2', 'Map 1 / Map 2 / Map 3', 'Map 1 / Map 10'],
  ]);
});

it('never offers to put a folder in itself', () => {
  expect(possibleParents(all, '2').map(({ id }) => id)).toEqual(['10', '1']);
});

it('stops when folders are in each other', () => {
  expect(pathTo([folder('a', 'b'), folder('b', 'a')], 'a')).toHaveLength(2);
});
