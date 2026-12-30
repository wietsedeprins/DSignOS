import { z } from 'zod';
import { catalogDataSchema, MAX_CATEGORIES, menuDataSchema } from './catalog.js';
import { colorSchema, idSchema, nameSchema, timezoneSchema } from './common.js';
import { publicationSchema, usageSchema } from './content.js';
import { localTimeSchema } from './schedules.js';
import { webAddressSchema } from './web-address.js';

/**
 * Apps are programs of our own with settings. Only a `webpage` shows something of others, and that
 * gets a place of its own in the browser of the player (ADR-074).
 */
export const appTypeSchema = z.enum([
  'clock',
  'countdown',
  'text',
  'ticker',
  'qr',
  'wifi',
  'weather',
  'agenda',
  'menu',
  'catalog',
  'album',
  'webpage',
  'stream',
  'camera',
  'radio',
  'music',
]);
export type AppType = z.infer<typeof appTypeSchema>;

export const DEFAULT_APP_MS = 15_000;
export const MAX_APPS = 200;
export const MAX_TRACKS = 200;
export const MAX_PAGES = 100;

export const appLanguageSchema = z.enum(['nl', 'fr', 'de', 'en']);
export type AppLanguage = z.infer<typeof appLanguageSchema>;

/**
 * What every app has. Unknown settings are dropped and not refused, so that an older player still shows
 * an app that has got a new one.
 */
const look = {
  /** Of the words and dates that the app adds itself. */
  language: appLanguageSchema,
  color: colorSchema,
  /** For titles and for what must stand out. */
  accent: colorSchema,
  /** Null shows what is behind it in a layout. */
  background: colorSchema.nullable(),
};
const titleSchema = z.string().trim().max(80);

const clockSettingsSchema = z.object({
  ...look,
  face: z.enum(['digital', 'analog']),
  show: z.enum(['time', 'date', 'both']),
  seconds: z.boolean(),
  /** Null for the time zone of the screen. */
  timezone: timezoneSchema.nullable(),
  /** For example the name of a city. */
  title: titleSchema,
});

const countdownSettingsSchema = z.object({
  ...look,
  title: titleSchema,
  /** up counts the time since then. */
  direction: z.enum(['down', 'up']),
  /** What the clock shows at that moment in `timezone`. */
  at: localTimeSchema,
  timezone: timezoneSchema,
  seconds: z.boolean(),
  /** Shown afterwards. Without it the app disappears, and a playlist skips it. */
  message: z.string().trim().max(200),
});

const textSettingsSchema = z
  .object({
    ...look,
    title: titleSchema,
    body: z.string().trim().max(2_000),
    align: z.enum(['left', 'center', 'right']),
  })
  .refine(({ title, body }) => title !== '' || body !== '', 'Fill in a title or a text');

const MAX_TICKER_LENGTH = 2_000;
const tickerSettingsSchema = z.object({
  ...look,
  lines: z
    .array(z.string().trim().min(1).max(300))
    .min(1)
    .max(20)
    .refine(
      (lines) => lines.join('').length <= MAX_TICKER_LENGTH,
      `Use at most ${MAX_TICKER_LENGTH} characters in total`,
    ),
  speed: z.enum(['slow', 'normal', 'fast']),
});

const qrSettingsSchema = z.object({
  ...look,
  /** Usually a web address. More text makes a code that is harder to scan. */
  content: z.string().trim().min(1).max(500),
  title: titleSchema,
});

/** Everybody in front of the screen can read this, so it is not treated as a secret. */
const wifiSettingsSchema = z
  .object({
    ...look,
    title: titleSchema,
    ssid: z.string().min(1).max(32),
    security: z.enum(['wpa', 'open']),
    password: z.string().max(63),
    hidden: z.boolean(),
    /** Also in letters, for people who cannot scan the code. */
    showPassword: z.boolean(),
  })
  .refine(({ security, password }) => security === 'open' || password.length >= 8, {
    path: ['password'],
    message: 'A wifi password has at least 8 characters',
  });

const weatherSettingsSchema = z.object({
  ...look,
  show: z.enum(['now', 'hours', 'days']),
});
const weatherSourceSchema = z.strictObject({
  name: nameSchema,
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});
export type WeatherSource = z.infer<typeof weatherSourceSchema>;

export const MAX_AGENDA_DAYS = 31;
const agendaSettingsSchema = z.object({
  ...look,
  title: titleSchema,
  /** How far to look ahead. 1 shows only today. */
  days: z.number().int().min(1).max(MAX_AGENDA_DAYS),
  maxEvents: z.number().int().min(1).max(20),
  showLocation: z.boolean(),
});
/** The address often gives access to the whole calendar, so it never goes to a player. */
const agendaSourceSchema = z.strictObject({
  url: z
    .string()
    .trim()
    .max(2_000)
    .overwrite((value) => value.replace(/^webcal:/i, 'https:'))
    .pipe(z.url({ protocol: /^https$/ })),
});
export type AgendaSource = z.infer<typeof agendaSourceSchema>;

/** The products are not in here. They come apart, so that a new price is no new manifest. */
const menuSettingsSchema = z.object({
  ...look,
  title: titleSchema,
  /** In the order in which they are shown. */
  categoryIds: z.array(idSchema).min(1).max(MAX_CATEGORIES),
  columns: z.number().int().min(1).max(4),
  showDescriptions: z.boolean(),
  showAllergens: z.boolean(),
  /** strike shows it crossed out, hide leaves it out. */
  soldOut: z.enum(['strike', 'hide']),
});

/** Products to browse on a touch screen. They come apart, like those of a menu. */
const catalogSettingsSchema = z.object({
  ...look,
  title: titleSchema,
  categoryIds: z.array(idSchema).min(1).max(MAX_CATEGORIES),
  showPrices: z.boolean(),
  showAllergens: z.boolean(),
  /** strike says that it is sold out, hide leaves it out. */
  soldOut: z.enum(['strike', 'hide']),
});

/** Uploaded pictures to leaf through, such as the pages of a brochure. */
const albumSettingsSchema = z.object({
  ...look,
  mediaIds: z
    .array(idSchema)
    .min(1)
    .max(MAX_PAGES)
    .refine((ids) => new Set(ids).size === ids.length, 'Every picture can be in the album once'),
  /** Turns the page by itself while nobody touches it. 0 for never. */
  autoSeconds: z.number().int().min(0).max(3_600),
});

const fitSchema = z.enum(['contain', 'cover']);

const webpageSettingsSchema = z.object({
  url: webAddressSchema,
  /** In percent. */
  zoom: z.number().int().min(25).max(400),
  /** Leaves out this many pixels at the top, such as the menu of a website. */
  top: z.number().int().min(0).max(10_000),
  /** Loads the page again while it stays on the screen. 0 for never. */
  refreshMinutes: z.number().int().min(0).max(1_440),
});

/** Live pictures over HLS, the usual way to send them to browsers. */
const streamSettingsSchema = z.object({
  url: webAddressSchema,
  fit: fitSchema,
  /** Also in a zone of a layout, because somebody asks for it here. */
  sound: z.boolean(),
});

/** A camera, or a decoder with an HDMI input, in a USB port of the player. */
const cameraSettingsSchema = z.object({
  /** Part of its name, for a player that has several. Empty for the first one. */
  device: z.string().trim().max(100),
  fit: fitSchema,
  sound: z.boolean(),
});

const radioSettingsSchema = z.object({ url: webAddressSchema });

const musicSettingsSchema = z.object({
  /** Uploaded sound, in this order. */
  mediaIds: z
    .array(idSchema)
    .min(1)
    .max(MAX_TRACKS)
    .refine((ids) => new Set(ids).size === ids.length, 'Every track can be in the list once'),
  shuffle: z.boolean(),
});

const app = {
  clock: { type: z.literal('clock'), settings: clockSettingsSchema },
  countdown: { type: z.literal('countdown'), settings: countdownSettingsSchema },
  text: { type: z.literal('text'), settings: textSettingsSchema },
  ticker: { type: z.literal('ticker'), settings: tickerSettingsSchema },
  qr: { type: z.literal('qr'), settings: qrSettingsSchema },
  wifi: { type: z.literal('wifi'), settings: wifiSettingsSchema },
  weather: { type: z.literal('weather'), settings: weatherSettingsSchema },
  agenda: { type: z.literal('agenda'), settings: agendaSettingsSchema },
  menu: { type: z.literal('menu'), settings: menuSettingsSchema },
  catalog: { type: z.literal('catalog'), settings: catalogSettingsSchema },
  album: { type: z.literal('album'), settings: albumSettingsSchema },
  webpage: { type: z.literal('webpage'), settings: webpageSettingsSchema },
  stream: { type: z.literal('stream'), settings: streamSettingsSchema },
  camera: { type: z.literal('camera'), settings: cameraSettingsSchema },
  radio: { type: z.literal('radio'), settings: radioSettingsSchema },
  music: { type: z.literal('music'), settings: musicSettingsSchema },
};

/** What a screen needs to know. Where the server gets its data from is left out. */
export const screenAppSchema = z.discriminatedUnion('type', [
  z.object(app.clock),
  z.object(app.countdown),
  z.object(app.text),
  z.object(app.ticker),
  z.object(app.qr),
  z.object(app.wifi),
  z.object(app.weather),
  z.object(app.agenda),
  z.object(app.menu),
  z.object(app.catalog),
  z.object(app.album),
  z.object(app.webpage),
  z.object(app.stream),
  z.object(app.camera),
  z.object(app.radio),
  z.object(app.music),
]);
export type ScreenApp = z.infer<typeof screenAppSchema>;
export type AppOf<T extends AppType> = Extract<ScreenApp, { type: T }>;

/** These are only heard: a playlist or layout has one as its background music. */
export type MusicApp = AppOf<'radio' | 'music'>;
export const isMusic = (app: ScreenApp): app is MusicApp =>
  app.type === 'radio' || app.type === 'music';
/** These come from outside while they are shown. */
export type LiveApp = AppOf<'webpage' | 'stream' | 'camera'>;
export const isLive = (app: ScreenApp): app is LiveApp =>
  app.type === 'webpage' || app.type === 'stream' || app.type === 'camera';
/** People can leaf through these on a touch screen. */
export type BrowseApp = AppOf<'catalog' | 'album'>;
export const isBrowsable = (app: ScreenApp): app is BrowseApp =>
  app.type === 'catalog' || app.type === 'album';
/** The others are drawn from their settings and data. */
export type DrawnApp = Exclude<ScreenApp, MusicApp | LiveApp | BrowseApp>;
export const isDrawn = (app: ScreenApp): app is DrawnApp =>
  !isMusic(app) && !isLive(app) && !isBrowsable(app);

/** The server looks whether these addresses can be used, but gets no data from them. */
export const CHECKED_TYPES: readonly AppType[] = ['webpage', 'stream', 'radio'];

/** `source` says where the server gets the data. The other apps need nothing from outside. */
export const saveAppSchema = z.discriminatedUnion('type', [
  z.strictObject({ name: nameSchema, ...app.clock }),
  z.strictObject({ name: nameSchema, ...app.countdown }),
  z.strictObject({ name: nameSchema, ...app.text }),
  z.strictObject({ name: nameSchema, ...app.ticker }),
  z.strictObject({ name: nameSchema, ...app.qr }),
  z.strictObject({ name: nameSchema, ...app.wifi }),
  z.strictObject({ name: nameSchema, ...app.weather, source: weatherSourceSchema }),
  z.strictObject({ name: nameSchema, ...app.agenda, source: agendaSourceSchema }),
  z.strictObject({ name: nameSchema, ...app.menu }),
  z.strictObject({ name: nameSchema, ...app.catalog }),
  z.strictObject({ name: nameSchema, ...app.album }),
  z.strictObject({ name: nameSchema, ...app.webpage }),
  z.strictObject({ name: nameSchema, ...app.stream }),
  z.strictObject({ name: nameSchema, ...app.camera }),
  z.strictObject({ name: nameSchema, ...app.radio }),
  z.strictObject({ name: nameSchema, ...app.music }),
]);
export type SaveApp = z.infer<typeof saveAppSchema>;

// ---- What the server fetches ------------------------------------------------------------------

export const weatherIconSchema = z.enum([
  'clear',
  'clear_night',
  'partly',
  'partly_night',
  'cloudy',
  'fog',
  'rain',
  'heavy_rain',
  'sleet',
  'snow',
  'thunder',
]);
export type WeatherIcon = z.infer<typeof weatherIconSchema>;

const weatherDataSchema = z.object({
  type: z.literal('weather'),
  place: z.string(),
  /** The licence of the source asks to name it on the screen. */
  attribution: z.string(),
  /** In order. More than is shown, so that a player without a connection can go on for a while. */
  hours: z.array(
    z.object({ at: z.iso.datetime(), temperature: z.number(), icon: weatherIconSchema }),
  ),
  days: z.array(
    z.object({
      date: z.iso.date(),
      min: z.number(),
      max: z.number(),
      icon: weatherIconSchema,
    }),
  ),
});
export type WeatherData = z.infer<typeof weatherDataSchema>;

const agendaDataSchema = z.object({
  type: z.literal('agenda'),
  /** The events are complete up to this moment. */
  until: z.iso.datetime(),
  events: z.array(
    z.object({
      title: z.string(),
      start: z.iso.datetime(),
      end: z.iso.datetime(),
      allDay: z.boolean(),
      location: z.string().nullable(),
    }),
  ),
});
export type AgendaData = z.infer<typeof agendaDataSchema>;

export const appDataSchema = z.discriminatedUnion('type', [
  weatherDataSchema,
  agendaDataSchema,
  menuDataSchema,
  catalogDataSchema,
]);
export type AppData = z.infer<typeof appDataSchema>;

/** Why there is nothing new. Screens go on with what they have for as long as that is useful. */
export const feedProblemSchema = z.enum([
  /** The source does not answer. */
  'unreachable',
  /** The source refuses, or does not know this address. */
  'refused',
  /** This address may not be used, for example because it lies in a private network. */
  'not_allowed',
  'not_a_calendar',
  'too_large',
  /** This server has no source for this kind of data. */
  'not_configured',
  /** This website does not allow other pages to show it. */
  'no_embedding',
  /** This stream may only be played on the website of its maker. */
  'no_sharing',
  'not_a_stream',
  'not_audio',
]);
export type FeedProblem = z.infer<typeof feedProblemSchema>;

export const appFeedSchema = z.object({
  /** Null while nothing was fetched yet, and for an app of which only the address is checked. */
  data: appDataSchema.nullable(),
  fetchedAt: z.iso.datetime().nullable(),
  problem: feedProblemSchema.nullable(),
});
export type AppFeed = z.infer<typeof appFeedSchema>;

// ---- Answers ----------------------------------------------------------------------------------

export const appSchema = z.object({
  id: idSchema,
  name: z.string(),
  app: screenAppSchema,
  /** Null for an app that needs nothing from outside. */
  feed: appFeedSchema.nullable(),
  /** The rest is the draft. Screens show what was last published. */
  ...publicationSchema.shape,
  updatedAt: z.iso.datetime(),
});
export type App = z.infer<typeof appSchema>;

export const appDetailSchema = appSchema.extend({
  /** Where the data comes from. Only somebody who may change the app sees the whole address. */
  source: z
    .union([
      z.object({ name: z.string(), latitude: z.number(), longitude: z.number() }),
      z.object({ url: z.string() }),
    ])
    .nullable(),
  usedIn: z.array(usageSchema),
});
export type AppDetail = z.infer<typeof appDetailSchema>;
