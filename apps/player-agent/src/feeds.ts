import { EventEmitter } from 'node:events';
import type { AppData } from '@dsignos/contracts';
import { type AppFeeds, feedAppsOf, openFeeds } from '@dsignos/player-protocol';
import type { Api } from './api.js';
import { log, reasonOf } from './log.js';
import type { Program } from './program.js';
import type { Identity, Store } from './store.js';

/**
 * The server fetches the weather and calendars at most this often itself. A menu or catalogue is asked for with
 * every heartbeat, because something that is sold out must be gone soon.
 */
const EVERY = 5 * 60_000;

/** The weather, calendars, menus and other data for apps. Kept on disk, for when there is no connection. */
export class Feeds extends EventEmitter<{ change: [] }> {
  private current: Omit<AppFeeds, 'more'> | null = null;
  private askedAt = -Infinity;

  constructor(
    private readonly store: Store,
    private readonly api: Pick<Api, 'feeds'>,
  ) {
    super();
    const stored = store.feeds;
    if (!stored) return;
    try {
      this.current = openFeeds(stored, stored.manifestKey);
    } catch (error) {
      // An older version of this software can have stored something else.
      log(`Stored app data cannot be used: ${reasonOf(error)}`);
    }
  }

  get apps(): Record<string, AppData> {
    // After this device was paired as another player, nothing of the old one may be shown.
    return this.current && this.current.playerId === this.store.playerId ? this.current.apps : {};
  }

  /** Asks for news when it is time, or when an app still has nothing to show. */
  async poll({ credential, manifestKey }: Identity, program: Program | null): Promise<void> {
    const wanted = program ? feedAppsOf(program.manifest) : [];
    if (wanted.length === 0) return;
    const { apps } = this;
    const isComplete = wanted.every((id) => id in apps);
    const hasMenu = wanted.some((id) =>
      ['menu', 'catalog'].includes(program?.manifest.apps?.[id]?.type ?? ''),
    );
    if (isComplete && !hasMenu && performance.now() - this.askedAt < EVERY) return;

    const mine = this.current?.playerId === this.store.playerId ? this.current : null;
    const { feeds } = await this.api.feeds(credential, mine?.digest ?? null);
    this.askedAt = performance.now();
    if (feeds === null) return;
    const next = openFeeds(feeds, manifestKey);
    if (next.playerId !== this.store.playerId) throw new Error('This data is for another player');
    if (mine && next.issuedAt < mine.issuedAt)
      throw new Error('This data is older than the current');
    this.store.saveFeeds({ ...feeds, manifestKey });
    this.current = next;
    this.emit('change');
  }
}
