import type { AdRef, AppData, ScreenApp } from '@dsignos/contracts';

/** What the agent tells the page on the same device. Both always come from the same release. */

export interface ScreenItem {
  mediaId: string;
  /** On the agent itself. */
  url: string;
  kind: 'image' | 'video';
  /** Null for a video that plays to its end. */
  durationMs: number | null;
}

/** An app, drawn by the page itself. */
export interface ScreenAppItem {
  kind: 'app';
  /** To find its data in the state. */
  appId: string;
  app: ScreenApp;
  durationMs: number;
}

/** A place for an advertisement. The page asks the agent which one, shortly before its turn. */
export interface ScreenAdSlot {
  kind: 'ad';
  placementId: string;
}

export interface AdRequest {
  placementId: string;
  /** The `key` of the content that plays, and which zone of it asks. */
  key: string;
  zone: number;
}

/** One time that an advertisement may be shown. */
export interface AdOffer {
  /** For the playback event, so that the agent recognises it. */
  eventId: string;
  item: ScreenItem;
  ad: AdRef;
  /** The page drops the offer when the manifest has changed or the time has passed. */
  manifestVersion: number;
  startBefore: number;
}

export interface ScreenZone {
  x: number;
  y: number;
  width: number;
  height: number;
  fit: 'contain' | 'cover';
  /** Only a playlist that fills the screen has sound, because several zones would mix. */
  muted: boolean;
  items: (ScreenItem | ScreenAppItem | ScreenAdSlot)[];
}

/** A canvas with zones, from the back to the front. A playlist is one zone without a canvas. */
export interface ScreenContent {
  type: 'playlist' | 'layout';
  id: string;
  /** Null to fill the screen, whatever its shape. */
  canvas: { width: number; height: number; background: string } | null;
  zones: ScreenZone[];
}

export interface ScreenState {
  /** Changes when the page must load itself again. */
  build: string;
  rotation: 0 | 90 | 180 | 270;
  timezone: string;
  /** What to add to the clock of the device. */
  clockOffsetMs: number;
  /** Of the player, in percent. The television has its own volume. */
  volume: number;
  /** What the server fetched for apps, by id. */
  appData: Record<string, AppData>;
  /** Set while the device has no access. `code` is null when the server cannot be reached. */
  pairing: { code: string | null } | null;
  /** Null when nothing plays. `key` changes when the content does. */
  playing: { key: string; manifestVersion: number; content: ScreenContent } | null;
  /** Why nothing plays. Null when nothing is planned for this moment. */
  notice: 'downloading' | 'nothing_planned' | null;
}

/** Sent every few seconds, so that a page that hangs is noticed. */
export interface Pulse {
  playing: boolean;
  frames: { total: number; dropped: number };
}
