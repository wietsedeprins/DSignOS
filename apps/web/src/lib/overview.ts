import type { Player } from '@dsignos/contracts';
import { byName } from './labels';

type State = Pick<Player, 'status' | 'problem'>;

const hasProblem = ({ status, problem }: State) => status === 'online' && problem !== null;

/** A screen that should work and does not, or that says itself that something is wrong. */
export const needsAttention = (player: State): boolean =>
  player.status === 'offline' || hasProblem(player);

/** An online screen with a problem counts as online too. */
export function countPlayers(players: State[]) {
  const having = (status: Player['status']) =>
    players.filter((player) => player.status === status).length;
  return {
    online: having('online'),
    offline: having('offline'),
    unpaired: having('unpaired'),
    problems: players.filter(hasProblem).length,
  };
}

/** What is wrong goes first, and then by name. What has no device goes last. */
export function attentionFirst<T extends State & { name: string }>(players: T[]): T[] {
  const rank = (player: T) => {
    if (player.status === 'offline') return 0;
    if (hasProblem(player)) return 1;
    return player.status === 'online' ? 2 : 3;
  };
  return byName(players, ({ name }) => name).sort((a, b) => rank(a) - rank(b));
}
