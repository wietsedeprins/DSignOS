import type { MediaFolder } from '@dsignos/contracts';
import { byName } from './labels';

/** From the outside in, with the folder itself as the last one. */
export function pathTo(folders: MediaFolder[], id: string | null): MediaFolder[] {
  const path: MediaFolder[] = [];
  let at = id;
  while (at !== null) {
    const folder = folders.find((it) => it.id === at);
    // The second check is only there so that wrong data can never keep this going.
    if (!folder || path.includes(folder)) break;
    path.unshift(folder);
    at = folder.parentId;
  }
  return path;
}

export const foldersIn = (folders: MediaFolder[], parentId: string | null): MediaFolder[] =>
  byName(
    folders.filter((it) => it.parentId === parentId),
    ({ name }) => name,
  );

/** All folders with their path, such as "Zomer / Terras", so that equal names can be told apart. */
export const folderOptions = (folders: MediaFolder[]): { id: string; label: string }[] =>
  byName(
    folders.map(({ id }) => ({
      id,
      label: pathTo(folders, id)
        .map(({ name }) => name)
        .join(' / '),
    })),
    ({ label }) => label,
  );

/** Where a folder can go: not into itself or into anything that it holds. */
export const possibleParents = (folders: MediaFolder[], id: string): MediaFolder[] =>
  folders.filter((it) => !pathTo(folders, it.id).some((above) => above.id === id));
