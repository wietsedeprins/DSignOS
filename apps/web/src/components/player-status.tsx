import type { PlayerStatus as Status } from '@dsignos/contracts';
import { PLAYER_STATUS_LABELS } from '../lib/labels';

/** How often screens about players look for news. */
export const PLAYER_POLL_MS = 10_000;

export function PlayerStatus({ status }: { status: Status }) {
  return <span className={`status ${status}`}>{PLAYER_STATUS_LABELS[status]}</span>;
}
