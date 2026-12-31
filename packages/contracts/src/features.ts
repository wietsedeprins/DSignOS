import { z } from 'zod';
import type { AppType } from './apps.js';
import type { SaveZone } from './layouts.js';
import type { SavePlaylistItem } from './playlists.js';

/**
 * What a customer has or has not, depending on its subscription. Everything else is for everybody:
 * what keeps screens going, such as offline playback, outages and emergencies, must never depend on
 * what somebody pays.
 */
export const featureSchema = z.enum([
  /** Happy hours and other promotions. */
  'promotions',
  /** Products from a spreadsheet. */
  'product_import',
  /** Days and hours for one item or file, only on screens with a tag, and media by tag. */
  'smart_playlists',
  'takeovers',
  /** Web pages, live streams, cameras and radio. */
  'live',
  'ads',
  /** AI assistants that connect with a key. */
  'assistants',
  /** Touch, the catalogue, buttons and sensors, screens in sync and video walls. */
  'interactive',
]);
export type Feature = z.infer<typeof featureSchema>;

/** Stored in one order and without doubles. */
export const saveFeaturesSchema = z
  .array(featureSchema)
  .max(100)
  .overwrite((chosen) => featureSchema.options.filter((feature) => chosen.includes(feature)));

/** Code in the error envelope. */
export const FEATURE_NOT_IN_PLAN = 'FEATURE_NOT_IN_PLAN';

const APP_FEATURES: Partial<Record<AppType, Feature>> = {
  ...{ webpage: 'live', stream: 'live', camera: 'live', radio: 'live' },
  catalog: 'interactive',
};

export const featureOfApp = (type: AppType): Feature | null => APP_FEATURES[type] ?? null;

export function featuresOfPlaylist(items: SavePlaylistItem[]): Feature[] {
  const isLimited = (item: SavePlaylistItem) =>
    'tag' in item || ('when' in item && (item.when !== null || item.screenTags.length > 0));
  return [
    ...(items.some(isLimited) ? (['smart_playlists'] as const) : []),
    ...(items.some((item) => 'placementId' in item) ? (['ads'] as const) : []),
  ];
}

export const featuresOfZones = (zones: Pick<SaveZone, 'action'>[]): Feature[] =>
  zones.some(({ action }) => action !== null) ? ['interactive'] : [];
