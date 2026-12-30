import type { Player } from '@dsignos/contracts';
import { describe, expect, it } from 'vitest';
import { attentionFirst, countPlayers, needsAttention } from './overview';

const player = (name: string, status: Player['status'], problem: string | null = null) => ({
  name,
  status,
  problem,
});
const players = [
  player('Zaal', 'online'),
  player('Nieuw', 'unpaired'),
  player('Etalage', 'online', 'disk_full'),
  player('Terras', 'offline', 'disk_full'),
  player('Bar', 'online'),
];

describe('overview', () => {
  it('counts a screen with a problem as online too, and one that is offline only once', () => {
    expect(countPlayers(players)).toEqual({ online: 3, offline: 1, unpaired: 1, problems: 1 });
  });

  it('puts what is wrong first', () => {
    const names = attentionFirst(players).map(({ name }) => name);
    expect(names).toEqual(['Terras', 'Etalage', 'Bar', 'Zaal', 'Nieuw']);
  });

  it('does not ask attention for a screen without a device', () => {
    expect(players.filter(needsAttention).map(({ name }) => name)).toEqual(['Etalage', 'Terras']);
  });
});
