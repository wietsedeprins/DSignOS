import { isDeepStrictEqual } from 'node:util';
import type { SaveZone } from '@dsignos/contracts';

/** What has to stay the same. The order is that of the whole layout. */
function fixedPart({ content, ...place }: SaveZone): object {
  if (place.lock === 'all') return { ...place, content };
  if (content?.type !== 'text') return { ...place, content: content?.type === 'shape' && content };
  const { text: _, ...look } = content;
  return { ...place, content: look };
}

/**
 * Whether somebody who may not change locks can save these zones. Zones without a lock may be
 * anywhere between the others.
 */
export function respectsLocks(before: SaveZone[], after: SaveZone[]): boolean {
  const locked = (zones: SaveZone[]) => zones.filter(({ lock }) => lock !== 'none').map(fixedPart);
  return isDeepStrictEqual(locked(before), locked(after));
}
