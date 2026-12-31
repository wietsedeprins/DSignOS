import { chmodSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { PlaybackEvent } from '@dsignos/contracts';
import type { SignedManifest } from '@dsignos/player-protocol';
import { log, reasonOf } from './log.js';

/** More than a month of pictures that change every ten seconds. */
const MAX_EVENTS = 300_000;
const KEEP_COMMANDS = 100;
/** Longer than the longest booking. */
const KEEP_AD_TOTALS = 400 * 24 * 60 * 60_000;
/** The one that plays, and the one before it. */
const KEEP_MANIFESTS = 2;

/** An id of a device and the key to check its manifests with. Together from one pairing offer. */
export interface Identity {
  credential: string;
  manifestKey: string;
}

export interface StoredManifest extends SignedManifest {
  version: number;
  /** The key that it was checked with. A new pairing can bring another key. */
  manifestKey: string;
}

export type StoredFeeds = Omit<StoredManifest, 'version'>;

export interface HandledCommand {
  id: string;
  type: string;
  result: 'done' | 'failed';
  error: string | null;
}

const SCHEMA = `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
  CREATE TABLE manifests (
    version INTEGER PRIMARY KEY,
    payload TEXT NOT NULL,
    signature TEXT NOT NULL,
    manifest_key TEXT NOT NULL
  ) STRICT;
  CREATE TABLE unused_assets (sha256 TEXT PRIMARY KEY, since INTEGER NOT NULL) STRICT;
  CREATE TABLE commands (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    type TEXT NOT NULL,
    result TEXT NOT NULL,
    error TEXT,
    acknowledged INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE TABLE events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    event_id TEXT NOT NULL UNIQUE,
    body TEXT NOT NULL
  ) STRICT;
  PRAGMA user_version = 1;`;

/** Brings a store of an earlier version up to date, one step at a time. */
const UPDATES = [
  `CREATE TABLE ad_totals (
     booking_id TEXT PRIMARY KEY,
     plays INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE ad_days (
     booking_id TEXT NOT NULL,
     day TEXT NOT NULL,
     plays INTEGER NOT NULL,
     PRIMARY KEY (booking_id, day)
   ) STRICT;
   PRAGMA user_version = 2;`,
  `CREATE TABLE app_feeds (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     payload TEXT NOT NULL,
     signature TEXT NOT NULL,
     manifest_key TEXT NOT NULL
   ) STRICT;
   PRAGMA user_version = 3;`,
];

type Setting =
  | 'credential'
  | 'previous_credential'
  | 'manifest_key'
  | 'player_id'
  | 'pending_credential'
  | 'pending_manifest_key'
  | 'last_heartbeat_at'
  | 'active_version'
  | 'volume'
  | 'volume_moment'
  | 'device'
  | 'tv_by_hand';

/** Everything that must survive a power cut. SQLite writes each change completely or not at all. */
export class Store {
  private readonly db: DatabaseSync;

  constructor(stateDir: string) {
    const directory = path.join(stateDir, 'state');
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const file = path.join(directory, 'player.db');
    try {
      this.db = open(file);
    } catch (error) {
      // A damaged card must not leave a black screen forever: start again and show a pairing code.
      log(`State is damaged and was put aside: ${reasonOf(error)}`);
      renameSync(file, `${file}.damaged`);
      for (const suffix of ['-wal', '-shm']) rmSync(file + suffix, { force: true });
      this.db = open(file);
    }
  }

  close(): void {
    this.db.close();
  }

  // ---- Identity ------------------------------------------------------------------------------

  get playerId(): string | null {
    return this.get('player_id');
  }

  get identity(): Identity | null {
    return this.identityFrom('credential', 'manifest_key');
  }

  /** Keeps working until the new credential has been used, because its answer can get lost. */
  get previousCredential(): string | null {
    return this.get('previous_credential');
  }

  /** From a code on the screen that nobody has entered yet, as far as this device knows. */
  get pending(): Identity | null {
    return this.identityFrom('pending_credential', 'pending_manifest_key');
  }

  savePending({ credential, manifestKey }: Identity): void {
    this.transaction(() => {
      this.set('pending_credential', credential);
      this.set('pending_manifest_key', manifestKey);
    });
  }

  /** The code was entered. */
  acceptPending(): void {
    const { pending } = this;
    if (!pending) return;
    this.transaction(() => {
      this.set('credential', pending.credential);
      this.set('manifest_key', pending.manifestKey);
      this.unset('previous_credential', 'pending_credential', 'pending_manifest_key');
    });
  }

  dropPending(): void {
    this.unset('pending_credential', 'pending_manifest_key');
  }

  rotateCredential(next: string): void {
    this.transaction(() => {
      this.set('previous_credential', this.get('credential') ?? '');
      this.set('credential', next);
    });
  }

  confirmCredential(): void {
    if (this.previousCredential !== null) this.unset('previous_credential');
  }

  restorePreviousCredential(): void {
    const previous = this.previousCredential;
    if (previous === null) return;
    this.transaction(() => {
      this.set('credential', previous);
      this.unset('previous_credential');
    });
  }

  /** Another player may belong to another customer, so nothing of the old one may stay. */
  becomePlayer(playerId: string): boolean {
    if (this.playerId === playerId) return false;
    this.transaction(() => {
      this.db.exec('DELETE FROM manifests; DELETE FROM events; DELETE FROM commands;');
      this.db.exec('DELETE FROM ad_totals; DELETE FROM ad_days; DELETE FROM app_feeds;');
      this.unset('active_version', 'volume', 'volume_moment', 'device', 'tv_by_hand');
      this.set('player_id', playerId);
    });
    return true;
  }

  get lastHeartbeatAt(): number {
    return Number(this.get('last_heartbeat_at') ?? 0);
  }

  set lastHeartbeatAt(time: number) {
    this.set('last_heartbeat_at', String(time));
  }

  /** In percent. Stays the same after a restart. */
  get volume(): number {
    return Number(this.get('volume') ?? 100);
  }

  set volume(percent: number) {
    this.set('volume', String(percent));
  }

  /** The moment during which somebody chose a volume. That choice then goes before the moment. */
  get volumeMoment(): string | null {
    return this.get('volume_moment');
  }

  set volumeMoment(id: string | null) {
    this.put('volume_moment', id);
  }

  /** About the television and the device, from the newest manifest. In JSON. */
  get device(): string | null {
    return this.get('device');
  }

  set device(json: string | null) {
    this.put('device', json);
  }

  /** What somebody asked of the television, and until when. In JSON. */
  get tvByHand(): string | null {
    return this.get('tv_by_hand');
  }

  set tvByHand(json: string | null) {
    this.put('tv_by_hand', json);
  }

  // ---- Manifests -----------------------------------------------------------------------------

  /** The one that plays first, and then the one before it. */
  manifests(): StoredManifest[] {
    const active = Number(this.get('active_version') ?? 0);
    return this.db
      .prepare(
        `SELECT version, payload, signature, manifest_key AS manifestKey FROM manifests
         ORDER BY version = ? DESC, version DESC`,
      )
      .all(active) as unknown as StoredManifest[];
  }

  /** The switch to other content: one transaction, so a power cut leaves the old or the new one. */
  activate({ version, payload, signature, manifestKey }: StoredManifest): void {
    this.transaction(() => {
      this.db
        .prepare('INSERT OR REPLACE INTO manifests VALUES (?, ?, ?, ?)')
        .run(version, payload, signature, manifestKey);
      this.set('active_version', String(version));
      this.db
        .prepare(
          `DELETE FROM manifests WHERE version NOT IN
             (SELECT version FROM manifests ORDER BY version DESC LIMIT ?)`,
        )
        .run(KEEP_MANIFESTS);
    });
  }

  removeManifest(version: number): void {
    this.db.prepare('DELETE FROM manifests WHERE version = ?').run(version);
  }

  /** The last data for apps, still signed. */
  get feeds(): StoredFeeds | null {
    const row = this.db
      .prepare('SELECT payload, signature, manifest_key AS manifestKey FROM app_feeds')
      .get();
    return (row as unknown as StoredFeeds | undefined) ?? null;
  }

  saveFeeds({ payload, signature, manifestKey }: StoredFeeds): void {
    this.db
      .prepare('INSERT OR REPLACE INTO app_feeds VALUES (1, ?, ?, ?)')
      .run(payload, signature, manifestKey);
  }

  /** Since when nothing needs this file. Starts counting at the first question. */
  unusedSince(sha256: string, now: number): number {
    this.db.prepare('INSERT OR IGNORE INTO unused_assets VALUES (?, ?)').run(sha256, now);
    const row = this.db.prepare('SELECT since FROM unused_assets WHERE sha256 = ?').get(sha256);
    return Number(row?.since ?? now);
  }

  forgetUnused(sha256: string): void {
    this.db.prepare('DELETE FROM unused_assets WHERE sha256 = ?').run(sha256);
  }

  // ---- Commands ------------------------------------------------------------------------------

  hasHandled(id: string): boolean {
    return this.db.prepare('SELECT 1 FROM commands WHERE id = ?').get(id) !== undefined;
  }

  saveCommand({ id, type, result, error }: HandledCommand): void {
    this.db
      .prepare('INSERT OR IGNORE INTO commands (id, type, result, error) VALUES (?, ?, ?, ?)')
      .run(id, type, result, error);
    this.db
      .prepare(
        `DELETE FROM commands WHERE acknowledged = 1 AND seq <=
           (SELECT max(seq) FROM commands) - ?`,
      )
      .run(KEEP_COMMANDS);
  }

  unacknowledged(): HandledCommand[] {
    return this.db
      .prepare('SELECT id, type, result, error FROM commands WHERE acknowledged = 0 ORDER BY seq')
      .all() as unknown as HandledCommand[];
  }

  acknowledged(id: string): void {
    this.db.prepare('UPDATE commands SET acknowledged = 1 WHERE id = ?').run(id);
  }

  // ---- Playback events -----------------------------------------------------------------------

  /** The page can send an event again when the answer got lost. Then this answers false. */
  addEvent(event: PlaybackEvent): boolean {
    const { changes, lastInsertRowid } = this.db
      .prepare('INSERT OR IGNORE INTO events (event_id, body) VALUES (?, ?)')
      .run(event.eventId, JSON.stringify(event));
    if (changes === 0) return false;
    // Rather lose the oldest ones than fill the disk.
    this.db.prepare('DELETE FROM events WHERE seq <= ?').run(Number(lastInsertRowid) - MAX_EVENTS);
    return true;
  }

  events(limit: number): PlaybackEvent[] {
    return this.db
      .prepare('SELECT body FROM events ORDER BY seq LIMIT ?')
      .all(limit)
      .map(({ body }) => JSON.parse(String(body)) as PlaybackEvent);
  }

  countEvents(): number {
    return Number(this.db.prepare('SELECT count(*) AS count FROM events').get()?.count);
  }

  removeEvents(ids: string[]): void {
    const remove = this.db.prepare('DELETE FROM events WHERE event_id = ?');
    this.transaction(() => ids.forEach((id) => remove.run(id)));
  }

  // ---- Advertisements ------------------------------------------------------------------------

  /**
   * How often a booking has played here. `played` is what the server knew of this player: more than
   * this device has counted when it replaced another one, or lost its state.
   */
  adCounts(bookingId: string, day: string, played: number): { total: number; today: number } {
    const read = (sql: string, ...values: string[]) =>
      Number(this.db.prepare(sql).get(...values)?.plays ?? 0);
    const total = read('SELECT plays FROM ad_totals WHERE booking_id = ?', bookingId);
    if (total < played) this.addToAd(bookingId, played - total, Date.now());
    return {
      total: Math.max(total, played),
      today: read('SELECT plays FROM ad_days WHERE booking_id = ? AND day = ?', bookingId, day),
    };
  }

  countAd(bookingId: string, day: string, now: number): void {
    this.transaction(() => {
      this.addToAd(bookingId, 1, now);
      this.db
        .prepare(
          `INSERT INTO ad_days VALUES (?, ?, 1)
           ON CONFLICT (booking_id, day) DO UPDATE SET plays = plays + 1`,
        )
        .run(bookingId, day);
      this.db.prepare('DELETE FROM ad_days WHERE booking_id = ? AND day < ?').run(bookingId, day);
      this.db
        .prepare('DELETE FROM ad_totals WHERE updated_at < ?')
        .run(Math.trunc(now) - KEEP_AD_TOTALS);
    });
  }

  private addToAd(bookingId: string, plays: number, now: number): void {
    this.db
      .prepare(
        `INSERT INTO ad_totals VALUES (?, ?, ?)
         ON CONFLICT (booking_id) DO UPDATE SET plays = plays + excluded.plays,
           updated_at = excluded.updated_at`,
      )
      .run(bookingId, plays, Math.trunc(now));
  }

  // ---- Helpers -------------------------------------------------------------------------------

  private identityFrom(credentialKey: Setting, manifestKeyKey: Setting): Identity | null {
    const credential = this.get(credentialKey);
    const manifestKey = this.get(manifestKeyKey);
    return credential !== null && manifestKey !== null ? { credential, manifestKey } : null;
  }

  private get(key: Setting): string | null {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row ? String(row.value) : null;
  }

  private set(key: Setting, value: string): void {
    this.db.prepare('INSERT OR REPLACE INTO settings VALUES (?, ?)').run(key, value);
  }

  /** Asked every second, so it writes only when something changes. */
  private put(key: Setting, value: string | null): void {
    if (value === this.get(key)) return;
    if (value === null) this.unset(key);
    else this.set(key, value);
  }

  private unset(...keys: Setting[]): void {
    const remove = this.db.prepare('DELETE FROM settings WHERE key = ?');
    for (const key of keys) remove.run(key);
  }

  private transaction(work: () => void): void {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      work();
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}

function open(file: string): DatabaseSync {
  const db = new DatabaseSync(file);
  try {
    // It holds the credential. The -wal and -shm files get the same permissions.
    chmodSync(file, 0o600);
    // FULL: what was confirmed is on the disk, also when the power goes out at that moment.
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA busy_timeout = 5000;');
    const check = db.prepare('PRAGMA quick_check(1)').get();
    if (check?.quick_check !== 'ok') throw new Error('Damaged database');
    if (db.prepare('PRAGMA user_version').get()?.user_version === 0) {
      db.exec(`BEGIN; ${SCHEMA} COMMIT;`);
    }
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version);
    for (const update of UPDATES.slice(version - 1)) db.exec(`BEGIN; ${update} COMMIT;`);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
