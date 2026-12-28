import type {
  CommandType,
  Location,
  MediaStatus,
  PlayerCommand,
  PlayerStatus,
  RejectionReason,
  ScanResult,
  Telemetry,
  Tenant,
  TenantRole,
} from '@dsignos/contracts';

export const ROLE_LABELS: Record<TenantRole, string> = {
  owner: 'eigenaar',
  admin: 'beheerder',
  editor: 'redacteur',
  viewer: 'kijker',
  advertiser: 'adverteerder',
};

export const STATUS_LABELS: Record<Tenant['status'], string> = {
  trial: 'proefperiode',
  active: 'actief',
  suspended: 'opgeschort',
  closed: 'afgesloten',
};

export const LOCATION_TYPE_LABELS: Record<Location['locationType'], string> = {
  permanent: 'vaste locatie',
  event: 'evenement',
  mobile: 'mobiel',
};

export const PLAYER_STATUS_LABELS: Record<PlayerStatus, string> = {
  unpaired: 'nog niet gekoppeld',
  online: 'online',
  offline: 'offline',
  revoked: 'toegang ingetrokken',
};

export const PLAYER_STATE_LABELS: Record<Telemetry['state'], string> = {
  idle: 'speelt niets af',
  playing: 'speelt af',
  error: 'fout bij afspelen',
};

export const NETWORK_LABELS: Record<Telemetry['network']['type'], string> = {
  ethernet: 'kabel',
  wifi: 'wifi',
  other: 'anders',
};

export const COMMAND_LABELS: Record<CommandType, string> = {
  refresh: 'vernieuwen',
  reboot: 'herstarten',
  screenshot: 'schermafdruk',
};

export const COMMAND_STATUS_LABELS: Record<PlayerCommand['status'], string> = {
  queued: 'wacht op de player',
  sent: 'ontvangen door de player',
  done: 'bevestigd door de player',
  failed: 'mislukt',
  expired: 'vervallen',
};

export const MEDIA_STATUS_LABELS: Record<MediaStatus, string> = {
  uploading: 'wordt geüpload',
  processing: 'wordt gecontroleerd',
  ready: 'klaar voor gebruik',
  rejected: 'geweigerd',
  failed: 'controle mislukt',
};

export const REJECTION_TEXTS: Record<RejectionReason, string> = {
  unsupported_type: 'Dit is geen JPEG-, PNG-, WebP- of MP4-bestand, ook al lijkt de naam erop.',
  damaged: 'Het bestand is beschadigd of onvolledig.',
  too_large: 'Het bestand is te groot: een afbeelding mag 25 MB zijn en een video 1 GB.',
  image_dimensions: 'De afbeelding is te groot: maximaal 8192 pixels per zijde en 50 megapixel.',
  video_codec: 'De video moet H.264 gebruiken, met geluid in AAC of MP3 of zonder geluid.',
  video_dimensions: 'De resolutie is te hoog: maximaal 1920 × 1080, of 1080 × 1920 staand.',
  video_frame_rate: 'De video heeft te veel beelden per seconde: maximaal 60.',
  video_too_long: 'De video duurt te lang: maximaal een uur.',
  malware: 'De virusscanner heeft iets gevonden in dit bestand.',
  duplicate: 'Dit bestand staat al in de bibliotheek.',
};

export const SCAN_LABELS: Record<ScanResult, string> = {
  clean: 'niets gevonden',
  not_scanned: 'niet uitgevoerd',
};

export const dateTime = (iso: string): string =>
  new Date(iso).toLocaleString('nl-BE', { dateStyle: 'short', timeStyle: 'short' });

/** "3 d 4 u", "4 u 12 min" or "12 min". */
export function duration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const [days, hours] = [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60)];
  if (days > 0) return `${days} d ${hours} u`;
  return hours > 0 ? `${hours} u ${minutes % 60} min` : `${minutes} min`;
}

export const gigabytes = (bytes: number): string =>
  `${(bytes / 1e9).toLocaleString('nl-BE', { maximumFractionDigits: 1 })} GB`;

/** "840 kB", "3,4 MB" or "1,1 GB". */
export function fileSize(bytes: number): string {
  if (bytes >= 1e9) return gigabytes(bytes);
  const [value, unit] = bytes >= 1e6 ? [bytes / 1e6, 'MB'] : [Math.max(1, bytes / 1e3), 'kB'];
  const digits = value < 10 && unit === 'MB' ? 1 : 0;
  return `${value.toLocaleString('nl-BE', { maximumFractionDigits: digits })} ${unit}`;
}

/** "0:12" or "1:02:03". */
export function playingTime(ms: number): string {
  const seconds = Math.round(ms / 1000);
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60];
  const hours = Math.floor(seconds / 3600);
  const [first, ...rest] = hours > 0 ? [hours, ...parts] : parts;
  return [first, ...rest.map((part) => String(part).padStart(2, '0'))].join(':');
}

/** Belgium, the rest of the EU, and the neighbours of the EU where customers may have a location. */
const COUNTRIES =
  'BE AT BG CH CY CZ DE DK EE ES FI FR GB GR HR HU IE IS IT LI LT LU LV MT NL NO PL PT RO SE SI SK'.split(
    ' ',
  );
const countryNames = new Intl.DisplayNames('nl-BE', { type: 'region' });

export const countryName = (code: string): string => countryNames.of(code) ?? code;

/** The choices for a country, with `current` added when the API holds one that is not in the list. */
export function countryOptions(current?: string): string[] {
  return withCurrent(COUNTRIES, current).sort((a, b) =>
    countryName(a).localeCompare(countryName(b), 'nl'),
  );
}

export function timezoneOptions(current?: string): string[] {
  return withCurrent(Intl.supportedValuesOf('timeZone'), current).sort();
}

function withCurrent(options: string[], current?: string): string[] {
  return current && !options.includes(current) ? [...options, current] : [...options];
}

export function byName<T>(items: T[], name: (item: T) => string): T[] {
  return [...items].sort((a, b) => name(a).localeCompare(name(b), 'nl', { numeric: true }));
}

/** Suggests the short name of a customer: "Café De Zwaan" becomes "cafe-de-zwaan". */
export function toSlug(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 63)
    .replace(/^-|-$/g, '');
}
