import type {
  AdRef,
  AppData,
  Element,
  ScreenApp,
  Transition,
  TvOff,
  When,
  ZoneAction,
} from '@dsignos/contracts';
import type { Manifest } from './manifest.js';

/** What the agent tells the page on the same device. Both always come from the same release. */

/** The page itself decides whether something may be shown now, so it also stops in time. */
export interface ScreenLimits {
  /** All of these, by the clock of the screen. Left out when it may always be shown. */
  when?: When[];
}

export interface ScreenItem extends ScreenLimits {
  mediaId: string;
  /** On the agent itself. */
  url: string;
  kind: 'image' | 'video';
  /** Null for a video that plays to its end. */
  durationMs: number | null;
}

/** An app, drawn by the page itself, or something that comes from outside while it is shown. */
export interface ScreenAppItem extends ScreenLimits {
  kind: 'app';
  /** To find its data in the state. */
  appId: string;
  app: ScreenApp;
  /** Of an album or a catalogue, in order. */
  pictures: { mediaId: string; /** On the agent. */ url: string }[];
  durationMs: number;
}

/** A text or a shape of a layout, drawn by the page itself. */
export interface ScreenElementItem extends ScreenLimits {
  kind: 'element';
  element: Element;
  /** Of the box around it, in pixels of the canvas. */
  width: number;
  height: number;
  /** Where the font is on the agent, when a customer uploaded it. */
  fontUrl: string | null;
  durationMs: number;
}

/** A place for an advertisement. The page asks the agent which one, shortly before its turn. */
export interface ScreenAdSlot {
  kind: 'ad';
  placementId: string;
}

/** All of another playlist, from `lists` of the content. */
export interface ScreenListItem extends ScreenLimits {
  kind: 'list';
  id: string;
}

/** A layout as one item of a playlist, from `layouts` of the content. */
export interface ScreenLayoutItem extends ScreenLimits {
  kind: 'layout';
  id: string;
  durationMs: number;
}

export type ScreenEntry =
  ScreenItem | ScreenAppItem | ScreenElementItem | ScreenAdSlot | ScreenListItem | ScreenLayoutItem;

export interface ScreenList {
  items: ScreenEntry[];
  /** Every round in another order, with the places for advertisements where they are. */
  shuffle: boolean;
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

export interface ScreenZone extends ScreenList {
  x: number;
  y: number;
  width: number;
  height: number;
  fit: 'contain' | 'cover';
  /** Only a playlist that fills the screen has sound, because several zones would mix. */
  muted: boolean;
  /** Also between the items of playlists inside this one. */
  transition: Transition;
  /** What a touch does. Null for nothing. */
  action: ZoneAction | null;
}

/** A canvas with zones, from the back to the front. */
export interface ScreenCanvas {
  /** Null to fill the screen, whatever its shape. */
  canvas: { width: number; height: number; background: string } | null;
  zones: ScreenZone[];
  /** After this time without a touch, the screen goes back to what it shows by itself. */
  idleMs: number;
}

/** A playlist is one zone without a canvas. */
export interface ScreenContent extends ScreenCanvas {
  type: 'playlist' | 'layout';
  id: string;
  /** What items refer to, by id, at any depth. A list never leads back to itself. */
  lists: Record<string, ScreenList>;
  layouts: Record<string, ScreenCanvas>;
}

/** What sounds behind everything on the screen. */
export type ScreenMusic =
  | { kind: 'radio'; url: string }
  | { kind: 'tracks'; /** On the agent. */ urls: string[]; shuffle: boolean };

export type ScreenSync = NonNullable<Manifest['sync']>;
export type ScreenWall = NonNullable<ScreenSync['wall']>;

/** A button or sensor. `code` is what the page hears. */
export type ScreenTrigger = NonNullable<Manifest['triggers']>[number];

/** What the agent answers when a visitor or a button asks for something, without advertisements. */
export interface OpenedContent {
  manifestVersion: number;
  content: ScreenContent;
}

/** How to reach the network that this device itself offers. */
export interface WifiHelp {
  ssid: string;
  password: string;
  /** Of the page where somebody chooses a network. */
  url: string;
  /** Joining: the own network is gone while the device tries this one. */
  joining: string | null;
  /** The network that it could not join. */
  failed: string | null;
}

/** What the device wants from the television. The program that starts the browser carries it out. */
export interface TvOrder {
  wanted: 'on' | 'off' | 'input';
  how: TvOff;
  /** The HDMI input of the other device. */
  hdmi: number | null;
  /** False when nobody chose anything about the television: then it is left alone. */
  controlled: boolean;
  /** Goes up when somebody asks for something, also when that is what it already wants. */
  revision: number;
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
  playing: {
    key: string;
    manifestVersion: number;
    content: ScreenContent;
    /** With music, everything else is silent. */
    music: ScreenMusic | null;
    /** An emergency or takeover: it goes before a visitor, and a touch does nothing. */
    urgent: boolean;
    /** Plays by the clock, together with other screens. */
    sync: ScreenSync | null;
  } | null;
  triggers: ScreenTrigger[];
  /** The television is off or shows another device, so this page shows nothing at all. */
  off: boolean;
  /** Set while a phone can bring this device on a wifi network. */
  wifi: WifiHelp | null;
  /** Why nothing plays. Null when nothing is planned for this moment. */
  notice: 'downloading' | 'nothing_planned' | null;
}

/** Sent every few seconds, so that a page that hangs is noticed. */
export interface Pulse {
  playing: boolean;
  frames: { total: number; dropped: number };
}
