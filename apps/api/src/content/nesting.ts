import { LAYOUT_IN_LAYOUT, PLAYLIST_LOOP } from '@dsignos/contracts';
import type { Database } from '@dsignos/database';
import { CodedException } from '@dsignos/server-kit';
import { HttpStatus } from '@nestjs/common';

/** What each playlist holds, by its id: other playlists, and whether there is a layout in it. */
export interface Nesting {
  playlists: Map<string, { children: Set<string>; hasLayout: boolean }>;
  /** Playlists in a zone of a layout. */
  inZones: Set<string>;
}

/** Why these cannot be shown, or null when they can. */
export function problemIn({ playlists, inZones }: Nesting): 'loop' | 'layout_in_layout' | null {
  /** Whether a playlist holds a layout, at any depth. Undefined while it is being looked at. */
  const known = new Map<string, boolean | undefined>();
  let loop = false;
  const holdsLayout = (id: string): boolean => {
    if (known.has(id)) {
      const found = known.get(id);
      if (found === undefined) loop = true;
      return found ?? false;
    }
    known.set(id, undefined);
    const { children = new Set<string>(), hasLayout = false } = playlists.get(id) ?? {};
    // All of them, so that no loop is missed.
    const holds = [...children].map(holdsLayout).includes(true) || hasLayout;
    known.set(id, holds);
    return holds;
  };
  for (const id of playlists.keys()) holdsLayout(id);
  if (loop) return 'loop';
  return [...inZones].some(holdsLayout) ? 'layout_in_layout' : null;
}

/**
 * Two changes that are fine by themselves can form a loop together, so within one customer they wait
 * for each other. Call this before locking anything else.
 */
export async function lockNesting(tx: Database, tenantId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`nesting/${tenantId}`}, 0))`;
}

/**
 * Refuses a playlist that ends up in itself, and a layout within a layout. Both the drafts and what
 * was published count, so that publishing can never cause it.
 */
export async function requireSoundNesting(tx: Database, tenantId: string): Promise<void> {
  const nesting: Nesting = { playlists: new Map(), inZones: new Set() };
  const add = (id: string, children: string[], hasLayout: boolean) => {
    const known = nesting.playlists.get(id) ?? { children: new Set(), hasLayout: false };
    for (const child of children) known.children.add(child);
    nesting.playlists.set(id, { ...known, hasLayout: known.hasLayout || hasLayout });
  };
  const drafts = await tx.playlistItem.findMany({
    where: { tenantId, OR: [{ childPlaylistId: { not: null } }, { layoutId: { not: null } }] },
    select: { playlistId: true, childPlaylistId: true, layoutId: true },
  });
  for (const { playlistId, childPlaylistId, layoutId } of drafts) {
    add(playlistId, childPlaylistId === null ? [] : [childPlaylistId], layoutId !== null);
  }
  const published = await tx.playlist.findMany({
    where: {
      tenantId,
      published: {
        OR: [{ playlistIds: { isEmpty: false } }, { layoutIds: { isEmpty: false } }],
      },
    },
    select: { id: true, published: { select: { playlistIds: true, layoutIds: true } } },
  });
  for (const { id, published: version } of published) {
    if (version) add(id, version.playlistIds, version.layoutIds.length > 0);
  }
  const zones = await tx.layoutZone.findMany({
    where: { tenantId, playlistId: { not: null } },
    select: { playlistId: true },
  });
  for (const { playlistId } of zones) if (playlistId) nesting.inZones.add(playlistId);
  const layouts = await tx.layout.findMany({
    where: { tenantId, published: { playlistIds: { isEmpty: false } } },
    select: { published: { select: { playlistIds: true } } },
  });
  for (const { published: version } of layouts) {
    for (const id of version?.playlistIds ?? []) nesting.inZones.add(id);
  }

  const problem = problemIn(nesting);
  if (problem === 'loop') throw playlistLoop();
  if (problem) {
    throw new CodedException(
      LAYOUT_IN_LAYOUT,
      'A playlist with a layout in it cannot be in a zone of a layout.',
      HttpStatus.CONFLICT,
    );
  }
}

export const playlistLoop = () =>
  new CodedException(PLAYLIST_LOOP, 'This playlist would end up in itself.', HttpStatus.CONFLICT);
