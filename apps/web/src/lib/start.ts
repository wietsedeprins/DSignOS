import type { DefaultContent, NamedContent, Permission, Player } from '@dsignos/contracts';

/** What somebody needs to walk through the whole start. */
export const START_PERMISSIONS: readonly Permission[] = [
  'locations:manage',
  'media:manage',
  'content:manage',
  'schedules:manage',
  'players:manage',
];

/** place: where the screen hangs. live: a paired screen that still has to show something. */
export type StartStep = 'place' | 'content' | 'screen' | 'live';

type State = Pick<Player, 'pairedAt' | 'playing'>;

/** A customer without any paired screen has not really begun. */
export const isStarting = (players: State[]): boolean =>
  players.every(({ pairedAt }) => pairedAt === null);

/**
 * How far a customer is. It follows from what there is, so somebody can stop, come back on another
 * computer, or do a part of it elsewhere in the dashboard.
 */
export function startOf<P extends State>({
  locations,
  defaults,
  players,
}: {
  locations: unknown[];
  defaults: DefaultContent;
  players: P[];
}): {
  /** The step to do now, or null when a screen works. */
  step: StartStep | null;
  /** What every screen shows when nothing is planned. */
  content: NamedContent | null;
  /** The screen that shows something, or else the one that is being set up. */
  screen: P | null;
} {
  const content = defaults.find(({ scope }) => scope.type === 'tenant')?.content ?? null;
  const working = players.find(({ playing }) => playing !== null);
  if (working) return { step: null, content, screen: working };
  const paired = players.find(({ pairedAt }) => pairedAt !== null);
  const screen = paired ?? players[0] ?? null;
  if (locations.length === 0) return { step: 'place', content, screen };
  if (!content) return { step: 'content', content, screen };
  return { step: paired ? 'live' : 'screen', content, screen };
}
