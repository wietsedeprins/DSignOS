import type {
  AiLanguage,
  ApiKeyAccess,
  Allergen,
  Discount,
  AppType,
  FeedProblem,
  AdvertiserStatus,
  BillingOverview,
  Booking,
  CampaignPhase,
  CampaignWarning,
  CommandType,
  CreativeStatus,
  GroupCommand,
  GroupSync,
  Invoice,
  InvoiceStatus,
  Orientation,
  PeppolStatus,
  ProgramLevel,
  Publication,
  Recurrence,
  Schedule,
  ScheduleWarning,
  Usage,
  Location,
  Mandate,
  Lock,
  MediaStatus,
  Player,
  PlayerCommand,
  PlayerProblem,
  PlayerStatus,
  RejectionReason,
  ScanResult,
  ShapeElement,
  Telemetry,
  Tenant,
  TenantRole,
  TextElement,
  Transition,
  TriggerInput,
  UploadMimeType,
  When,
  MomentAction,
  TvOff,
  TvState,
  Feature,
} from '@dsignos/contracts';
import { extensionOf } from '@dsignos/contracts';
import { weekdayOf } from '@dsignos/scheduling';
import { euroText } from './prices';

export const ROLE_LABELS: Record<TenantRole, string> = {
  owner: 'eigenaar',
  admin: 'beheerder',
  editor: 'redacteur',
  viewer: 'kijker',
  advertiser: 'adverteerder',
};

export const FEATURE_LABELS: Record<Feature, string> = {
  promotions: 'Acties en happy hour',
  product_import: 'Producten uit Excel',
  smart_playlists: 'Voorwaarden en tags bij het afspelen',
  takeovers: 'Schermen overnemen',
  live: 'Webpagina’s, livebeeld en radio',
  ads: 'Reclame met rapport',
  assistants: 'Koppelen met een AI-assistent',
  interactive: 'Interactieve schermen: aanraken, knoppen, gelijklopend en videomuur',
};

export const STATUS_LABELS: Record<Tenant['status'], string> = {
  trial: 'proefperiode',
  active: 'actief',
  suspended: 'opgeschort',
  closed: 'afgesloten',
};

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  draft: 'concept',
  sending: 'wordt verstuurd',
  open: 'te betalen',
  pending: 'betaling onderweg',
  paid: 'betaald',
  overdue: 'te laat',
  reversed: 'betaling teruggedraaid',
  cancelled: 'geannuleerd',
  failed: 'mislukt',
};

/** An invoice that is collected by itself is not paid yet while the money is on its way. */
export const invoiceState = ({ status, automatic }: Pick<Invoice, 'status' | 'automatic'>) =>
  automatic && status === 'pending' ? 'wordt automatisch geïnd' : INVOICE_STATUS_LABELS[status];

/** "bankrekening die eindigt op 7034". */
export function mandateText({ method, accountHint }: Mandate): string {
  const what = method === 'creditcard' ? 'kaart' : 'bankrekening';
  return accountHint ? `${what} die eindigt op ${accountHint}` : what;
}

export const PEPPOL_LABELS: Record<PeppolStatus, string> = {
  pending: 'Peppol: onderweg',
  delivered: 'Peppol: verstuurd',
  failed: 'Peppol: mislukt',
};

export const euros = (cents: number): string =>
  (cents / 100).toLocaleString('nl-BE', { style: 'currency', currency: 'EUR' });

/** "januari 2027" for 2027-01. */
export const monthLabel = (month: string): string =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString('nl-BE', {
    ...{ month: 'long', year: 'numeric', timeZone: 'UTC' },
  });

/** "2026-12" for 2027-01 and -1. */
export function monthPlus(month: string, count: number): string {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + count);
  return date.toISOString().slice(0, 7);
}

/** "vanaf januari 2027 tot en met maart 2027". */
export const periodText = (firstMonth: string, lastMonth: string | null): string =>
  `vanaf ${monthLabel(firstMonth)}${lastMonth === null ? '' : ` tot en met ${monthLabel(lastMonth)}`}`;

const GIB = 1024 ** 3;

/** "3,2 van 50 GB". The limit is agreed in these larger gigabytes. */
export const storageText = ({ usedBytes, limitBytes }: BillingOverview['storage']): string => {
  const used = (usedBytes / GIB).toLocaleString('nl-BE', { maximumFractionDigits: 1 });
  return `${used} van ${(limitBytes / GIB).toLocaleString('nl-BE')} GB`;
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
  set_volume: 'volume',
  tv_on: 'tv aan',
  tv_off: 'tv uit',
  tv_auto: 'tv volgt de uren',
};

export const TV_OFF_LABELS: Record<TvOff, string> = {
  cec: 'Over de HDMI-kabel, zoals met de afstandsbediening',
  signal: 'Geen beeld meer sturen, voor een monitor',
  black: 'Alleen een zwart beeld',
};

/** What the player software says, which is in English. */
const COMMAND_ERRORS: Record<string, string> = {
  'The screen does not respond.': 'Het scherm reageert niet.',
  'The server refused the screenshot.': 'De server heeft de schermafdruk geweigerd.',
  'This device may not be restarted from a distance.':
    'Dit toestel mag niet van op afstand herstarten.',
  'This player software cannot do that yet.': 'Deze playersoftware kan dat nog niet. Werk ze bij.',
};
export const commandError = (error: string): string => COMMAND_ERRORS[error] ?? error;

export function groupCommandText({ queued, skipped }: GroupCommand): string {
  const sent = `Klaargezet voor ${queued} ${queued === 1 ? 'player' : 'players'}.`;
  return skipped === 0
    ? sent
    : `${sent} ${skipped} overgeslagen: zonder toestel, of de opdracht wachtte er al.`;
}

const PROBLEM_TEXTS: Record<PlayerProblem, string> = {
  screen_silent: 'het scherm reageert niet',
  download_failed: 'nieuwe inhoud downloaden lukt niet',
  disk_full: 'de opslag is vol',
  media_failed: 'een bestand kon niet worden getoond',
};
/** A newer player can send a code that this dashboard does not know. */
export const problemText = (code: string): string =>
  (PROBLEM_TEXTS as Record<string, string>)[code] ?? 'de player meldt een fout';

const PLAYBACK_ERRORS: Record<string, string> = {
  load: 'kon niet worden geopend',
  load_timeout: 'openen duurde te lang',
  autoplay: 'de browser wilde niet starten',
  decode: 'fout tijdens het afspelen',
  stalled: 'bleef hangen',
};
export const playbackErrorText = (code: string | null): string =>
  PLAYBACK_ERRORS[code ?? ''] ?? 'onbekende fout';

/** What is on the television, for a list of screens. */
export function playingText({ playing, tv }: Pick<Player, 'playing' | 'tv'>): string {
  if (tv?.wanted === 'off') return 'Tv uit';
  if (tv?.wanted === 'input') return 'Tv toont een ander toestel';
  return playing ? (playing.name ?? 'Verwijderde inhoud') : 'Niets';
}

/** What the player asks of the television, and what that says itself. */
export function tvText(tv: TvState): string {
  const wanted = { on: 'aan', off: 'uit', input: 'toont een ander toestel' }[tv.wanted];
  const byHand = tv.byHand ? ', omdat iemand het vroeg' : '';
  const isWrong = tv.answer !== null && tv.answer !== (tv.wanted === 'off' ? 'off' : 'on');
  const answer = isWrong
    ? `. De tv zegt zelf dat ze ${tv.answer === 'on' ? 'aan' : 'uit'} staat`
    : '';
  return `${wanted}${byHand}${answer}`;
}

export const momentText = (action: MomentAction): string =>
  action.type === 'volume' ? `Volume ${action.volume}%` : `Tv op HDMI ${action.hdmi}`;

/** Whether the screen already shows what it should. Null while the player never asked. */
export function updateText({
  heldVersion,
  manifest,
  waitsForNight = false,
}: Pick<Player, 'heldVersion' | 'manifest'> & Partial<Pick<Player, 'waitsForNight'>>) {
  if (manifest.latest === null) return null;
  const text =
    manifest.active === manifest.latest
      ? 'bijgewerkt'
      : waitsForNight
        ? 'nieuwe inhoud wacht op de nacht'
        : 'nieuwe inhoud nog niet actief';
  return heldVersion === null ? text : `teruggezet naar versie ${heldVersion}, ${text}`;
}

/** "3 online, 1 offline, 1 met een probleem". */
export function overviewText(players: Pick<Player, 'status' | 'problem'>[]): string {
  const count = (test: (player: Pick<Player, 'status' | 'problem'>) => boolean, label: string) => {
    const found = players.filter(test).length;
    return found === 0 ? [] : [`${found} ${label}`];
  };
  return [
    ...count(({ status }) => status === 'online', 'online'),
    ...count(({ status }) => status === 'offline', 'offline'),
    ...count(({ status }) => status === 'unpaired', 'nog niet gekoppeld'),
    ...count(({ status }) => status === 'revoked', 'zonder toegang'),
    ...count(({ status, problem }) => status === 'online' && problem !== null, 'met een probleem'),
  ].join(', ');
}

export const degrees = (value: number): string => `${Math.round(value)} °C`;
export const percent = (value: number): string => `${Math.round(value)}%`;

export const COMMAND_STATUS_LABELS: Record<PlayerCommand['status'], string> = {
  queued: 'wacht op de player',
  sent: 'ontvangen door de player',
  done: 'bevestigd door de player',
  failed: 'mislukt',
  expired: 'vervallen',
};

export const MEDIA_STATUS_LABELS: Record<MediaStatus, string> = {
  uploading: 'wordt geüpload',
  processing: 'wordt verwerkt',
  ready: 'klaar voor gebruik',
  rejected: 'geweigerd',
  failed: 'verwerken mislukt',
};

/** "JPG" or "DOCX": what people see at the end of a file name. */
export const mediaTypeText = (type: UploadMimeType): string => extensionOf(type).toUpperCase();

export const REJECTION_TEXTS: Record<RejectionReason, string> = {
  unsupported_type: 'Dit soort bestand kan DSignOS niet lezen, ook al lijkt de naam erop.',
  damaged: 'Het bestand is beschadigd of onvolledig.',
  too_large:
    'Het bestand is te groot: een afbeelding mag 25 MB zijn, een document 50 MB, muziek 200 MB en een video 1 GB.',
  image_dimensions: 'De afbeelding is te groot: maximaal 8192 pixels per zijde en 50 megapixel.',
  video_codec: 'In dit bestand zit geen video die DSignOS kan lezen.',
  video_dimensions: 'De resolutie is te hoog: maximaal 7680 × 4320.',
  video_frame_rate: 'De video heeft te veel beelden per seconde: maximaal 60.',
  video_too_long: 'De video duurt te lang: maximaal een uur.',
  audio_too_long: 'Dit bestand duurt te lang: maximaal vier uur.',
  malware: 'De virusscanner heeft iets gevonden in dit bestand.',
  duplicate: 'Dit bestand staat al in de bibliotheek.',
  storage_full: 'Na het omzetten is er niet genoeg opslag meer. Verwijder eerst andere media.',
  too_many_pages: 'Het document is te lang: maximaal 50 pagina’s.',
  document_locked: 'Het document is beveiligd met een wachtwoord. Haal dat er eerst af.',
  documents_off:
    'Deze server kan geen Word-, Excel- en PowerPoint-bestanden omzetten. Bewaar het bestand als pdf.',
};

export const SCAN_LABELS: Record<ScanResult, string> = {
  clean: 'niets gevonden',
  not_scanned: 'niet uitgevoerd',
};

export const APP_LABELS: Record<AppType, string> = {
  clock: 'Klok en datum',
  countdown: 'Aftellen',
  text: 'Tekst',
  ticker: 'Lichtkrant',
  qr: 'QR-code',
  wifi: 'Wifi delen',
  weather: 'Weer',
  agenda: 'Agenda',
  menu: 'Menukaart of prijslijst',
  catalog: 'Catalogus om aan te raken',
  album: 'Fotoalbum of brochure',
  webpage: 'Webpagina',
  stream: 'Livestream',
  camera: 'Camera of decoder',
  radio: 'Radio',
  music: 'Eigen muziek',
};

export const APP_DESCRIPTIONS: Record<AppType, string> = {
  clock: 'De tijd, de datum of allebei, met cijfers of wijzers.',
  countdown: 'Hoelang nog tot een moment, of hoelang al sinds dan.',
  text: 'Een titel met een korte boodschap.',
  ticker: 'Een of meer berichten die over het scherm lopen.',
  qr: 'Een code die bezoekers scannen, bijvoorbeeld voor je kaart.',
  wifi: 'Een code waarmee gasten meteen op je wifi zitten.',
  weather: 'Het weer van nu, de komende uren of de komende dagen.',
  agenda: 'Wat er op je Google- of Outlook-agenda staat.',
  menu: 'Je producten met hun prijzen, allergenen en acties.',
  catalog: 'Bezoekers bladeren op een aanraakscherm door je producten, met foto’s en prijzen.',
  album: 'Afbeeldingen of bladzijden waar bezoekers op een aanraakscherm door bladeren.',
  webpage: 'Een pagina van het internet, zoals je eigen website of een online presentatie.',
  stream: 'Live beeld van een HLS-adres, dat meestal eindigt op .m3u8.',
  camera: 'Beeld van een webcam, of van een decoder via een HDMI-naar-USB-stick in de player.',
  radio: 'Internetradio als achtergrondmuziek.',
  music: 'Je eigen muziekbestanden als achtergrondmuziek, ook zonder internet.',
};

export const ALLERGEN_LABELS: Record<Allergen, string> = {
  gluten: 'gluten',
  crustaceans: 'schaaldieren',
  eggs: 'ei',
  fish: 'vis',
  peanuts: 'pinda',
  soy: 'soja',
  milk: 'melk',
  nuts: 'noten',
  celery: 'selderij',
  mustard: 'mosterd',
  sesame: 'sesam',
  sulphites: 'sulfiet',
  lupin: 'lupine',
  molluscs: 'weekdieren',
};

export function discountText(discount: Discount): string {
  switch (discount.type) {
    case 'percent':
      return `${discount.percent}% korting`;
    case 'amount':
      return `${euroText(discount.cents)} korting`;
    case 'price':
      return `voor ${euroText(discount.cents)}`;
    case 'none':
      return 'alleen tekst';
  }
}

/** "elke vr, za van 17:00 tot 19:00, vanaf 01/02/2027". */
export function hoursText({ weekdays, startTime, endTime, firstDate, lastDate }: When): string {
  const isAllDay = startTime === '00:00' && endTime === '00:00';
  return [
    `${daysText(weekdays)} ${isAllDay ? 'de hele dag' : `van ${startTime} tot ${endTime}`}`,
    firstDate && `vanaf ${localDate(firstDate)}`,
    lastDate && `tot en met ${localDate(lastDate)}`,
  ]
    .filter(Boolean)
    .join(', ');
}

export const FEED_PROBLEM_TEXTS: Record<FeedProblem, string> = {
  unreachable: 'De bron antwoordt niet. We blijven het proberen.',
  refused:
    'De bron weigert, of kent dit adres niet. Controleer het adres, en of de agenda gedeeld is.',
  not_allowed: 'Dit adres mag niet. Gebruik een openbaar adres dat begint met https.',
  not_a_calendar:
    'Op dit adres staat geen agenda. Kopieer het adres in iCal-formaat, dat meestal eindigt op .ics.',
  too_large: 'Deze agenda is te groot om te lezen.',
  not_configured: 'Het weer is op deze server nog niet ingeschakeld. Vraag het aan de beheerder.',
  no_embedding:
    'Deze website staat niet toe dat andere pagina’s haar tonen. Op een scherm blijft ze dus leeg. Vraag de maker naar een adres om in te sluiten.',
  no_sharing:
    'Deze stream mag alleen op de website van de maker spelen. Op een scherm werkt hij niet. Vraag de maker om hem open te zetten (CORS).',
  not_a_stream:
    'Op dit adres staat geen HLS-stream. Zo’n adres eindigt meestal op .m3u8. Een gewone pagina met een speler voeg je toe als webpagina.',
  not_audio:
    'Op dit adres staat geen radio. Zoek het adres van de stream zelf, en niet dat van de website van de zender.',
};

export const ORIENTATION_LABELS: Record<Orientation, string> = {
  landscape: 'liggend',
  portrait: 'staand',
};

export const PRIORITY_LABELS: Record<number, string> = { 1: 'laag', 2: 'normaal', 3: 'hoog' };

export const LEVEL_LABELS: Record<ProgramLevel, string> = {
  emergency: 'noodmelding',
  takeover: 'overname',
  scheduled: 'gepland',
  default: 'standaardinhoud',
  fallback: 'algemene standaardinhoud',
};

/** "Toets B", or "Pin GPIO 17". Another key keeps the name that browsers give it. */
export const inputText = (input: TriggerInput): string =>
  input.type === 'pin'
    ? `Pin GPIO ${input.pin}`
    : `Toets ${input.code.replace(/^(Key|Digit)(?=.$)/, '')}`;

/** "Toog, Raam en Zaal". */
export const namesText = (names: string[]): string =>
  new Intl.ListFormat('nl-BE', { type: 'conjunction' }).format(names);

export const USAGE_LABELS: Record<Usage['type'], string> = {
  playlist: 'afspeellijst',
  layout: 'schermindeling',
  schedule: 'planning',
  default: 'standaardinhoud',
  player: 'teruggezet scherm',
  campaign: 'reclamecampagne',
  brand: 'huisstijl',
  app: 'app',
  product: 'product',
  trigger: 'knop of sensor',
};

export const SYNC_LABELS: Record<GroupSync['mode'], string> = {
  off: 'elk voor zich',
  together: 'gelijk',
  wall: 'videomuur',
};

export const SHAPE_LABELS: Record<ShapeElement['shape'], string> = {
  rectangle: 'rechthoek',
  ellipse: 'cirkel of ovaal',
  triangle: 'driehoek',
  arrow: 'pijl',
};

export const ALIGN_LABELS: Record<TextElement['align'], string> = {
  left: 'links',
  center: 'in het midden',
  right: 'rechts',
};

export const VERTICAL_LABELS: Record<TextElement['vertical'], string> = {
  top: 'bovenaan',
  middle: 'in het midden',
  bottom: 'onderaan',
};

export const LOCK_LABELS: Record<Lock, string> = {
  none: 'Alles',
  place: 'Alleen de inhoud',
  all: 'Niets',
};

/** Monday first, like the numbers 1 to 7 of the API. */
export const WEEKDAYS = [
  'maandag',
  'dinsdag',
  'woensdag',
  'donderdag',
  'vrijdag',
  'zaterdag',
  'zondag',
] as const;

export function publicationText({ published, hasChanges }: Publication): string {
  if (!published) return 'nog niet gepubliceerd';
  return hasChanges
    ? `versie ${published.version}, met wijzigingen`
    : `versie ${published.version}`;
}

/** What screens show now, and whether something newer waits for publishing. */
export function onScreens({ published, hasChanges }: Publication): string {
  if (!published) return 'Nog niet gepubliceerd: schermen kunnen dit nog niet tonen.';
  const shown = `Schermen tonen versie ${published.version} van ${dateTime(published.publishedAt)}.`;
  return hasChanges ? `${shown} Er zijn opgeslagen wijzigingen die nog niet te zien zijn.` : shown;
}

/** "31/12/2026" for a local date such as 2026-12-31. */
export const localDate = (date: string): string => date.slice(0, 10).split('-').reverse().join('/');

/** "elke ma, wo van 11:30 tot 14:00, vanaf 01/02/2027". */
export function scheduleText({
  start,
  end,
  recurrence,
}: Pick<Schedule, 'start' | 'end' | 'recurrence'>) {
  const [from, to] = [start.slice(11), end?.slice(11)];
  if (!recurrence) {
    if (end === null) return `vanaf ${localDate(start)} ${from}, tot iemand het stopt`;
    const until = end.slice(0, 10) === start.slice(0, 10) ? to : `${localDate(end)} ${to}`;
    return `${localDate(start)} van ${from} tot ${until}`;
  }
  const { until } = recurrence;
  const last = until === null ? '' : ` tot en met ${localDate(until)}`;
  const nights = daysBetween(start, end ?? start);
  const later =
    'weekdays' in recurrence || nights === 0
      ? ''
      : ` (${nights} ${nights === 1 ? 'dag' : 'dagen'} later)`;
  return `${repeatText(recurrence, start)} van ${from} tot ${to}${later}, vanaf ${localDate(start)}${last}`;
}

const daysText = (weekdays: number[]): string =>
  weekdays.length === 7
    ? 'elke dag'
    : `elke ${weekdays.map((day) => WEEKDAYS[day - 1]?.slice(0, 2)).join(', ')}`;

const daysBetween = (start: string, end: string): number =>
  (Date.parse(end.slice(0, 10)) - Date.parse(start.slice(0, 10))) / 86_400_000;

const RANKS = ['eerste', 'tweede', 'derde', 'vierde'];
const monthDay = new Intl.DateTimeFormat('nl-BE', {
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});

/** "25 december", for a date such as 2027-12-25. */
export const dayText = (date: string): string => monthDay.format(new Date(date));

/** "elke ma, wo", "elke maand op de tweede dinsdag" or "elk jaar op 1 december". */
export function repeatText(recurrence: Recurrence, start: string): string {
  if ('weekdays' in recurrence) return daysText(recurrence.weekdays);
  const date = start.slice(0, 10);
  const day = Number(date.slice(8));
  if ('yearly' in recurrence) return `elk jaar op ${monthDay.format(new Date(date))}`;
  if (recurrence.monthly === 'date') {
    return `elke maand op dag ${day}${day > 28 ? ' (of de laatste dag)' : ''}`;
  }
  const rank = recurrence.monthly === 'weekday' ? RANKS[Math.ceil(day / 7) - 1] : 'laatste';
  return `elke maand op de ${rank} ${WEEKDAYS[weekdayOf(date) - 1]}`;
}

export function warningText(warning: ScheduleWarning): string {
  switch (warning.type) {
    case 'overlap': {
      const { schedule, firstAt, wins, screens } = warning;
      const winner = wins ? 'deze planning' : `“${schedule.name}”`;
      return (
        `Overlapt met “${schedule.name}” op ${screens.join(', ')}, voor het eerst op ` +
        `${dateTime(firstAt)}. Dan speelt ${winner}. Kies een andere prioriteit om dat te veranderen.`
      );
    }
    case 'other_timezone':
      return `Op ${warning.screens.join(', ')} is het dan een ander uur, want dat scherm staat in een andere tijdzone.`;
    case 'no_screens':
      return 'Er staan nu geen schermen in de gekozen groepen, dus dit speelt nergens.';
    case 'finished':
      return 'Deze planning is voorbij of valt op geen enkele dag, dus ze speelt niet.';
  }
}

export const ADVERTISER_STATUS_LABELS: Record<AdvertiserStatus, string> = {
  pending: 'wacht op goedkeuring',
  approved: 'goedgekeurd',
  blocked: 'geblokkeerd',
};

export const CREATIVE_STATUS_LABELS: Record<CreativeStatus, string> = {
  pending: 'wacht op goedkeuring',
  approved: 'goedgekeurd',
  rejected: 'afgewezen',
};

export const CAMPAIGN_PHASE_LABELS: Record<CampaignPhase, string> = {
  draft: 'concept',
  submitted: 'wacht op goedkeuring',
  rejected: 'afgewezen',
  paused: 'gepauzeerd',
  scheduled: 'gepland',
  active: 'loopt',
  completed: 'afgelopen',
};

export const count = (value: number): string => value.toLocaleString('nl-BE');

/** "elke ma, wo van 11:30 tot 14:00, vanaf 01/02/2027 tot en met 28/02/2027". */
export function bookingText(
  booking: Pick<Booking, 'firstDate' | 'lastDate' | 'weekdays' | 'startTime' | 'endTime'>,
): string {
  const { firstDate, lastDate, weekdays, startTime, endTime } = booking;
  return scheduleText({
    start: `${firstDate}T${startTime}`,
    end: `${firstDate}T${endTime}`,
    recurrence: { weekdays, until: lastDate },
  }).replace('van 00:00 tot 00:00', 'de hele dag');
}

/** "120 van 1.000 weergaven, hoogstens 50 per dag op elk scherm". */
export function playsText({
  plays,
  maxPlays,
  maxPlaysPerDay,
}: Pick<Booking, 'plays' | 'maxPlays' | 'maxPlaysPerDay'>): string {
  const total =
    maxPlays === null
      ? `${count(plays)} weergaven`
      : `${count(plays)} van ${count(maxPlays)} weergaven`;
  return maxPlaysPerDay === null
    ? total
    : `${total}, hoogstens ${count(maxPlaysPerDay)} per dag op elk scherm`;
}

export const TRANSITION_LABELS: Record<Transition, string> = {
  none: 'geen, meteen het volgende',
  fade: 'vervagen',
  slide: 'schuiven',
};

export function campaignWarningText(warning: CampaignWarning): string {
  switch (warning.type) {
    case 'advertiser_not_approved':
      return 'De adverteerder is niet goedgekeurd, dus er speelt niets van deze campagne.';
    case 'no_approved_creative':
      return 'Er is nog geen goedgekeurde afbeelding of video, dus er speelt niets.';
    case 'placement_unused':
      return `De reclameplaats “${warning.placement}” staat in geen enkele gepubliceerde afspeellijst.`;
    case 'no_screens':
      return `In de gekozen schermgroepen voor “${warning.placement}” staan nu geen schermen.`;
    case 'misfit':
      return warning.reason === 'too_long'
        ? `“${warning.creative}” duurt te lang voor “${warning.placement}” en speelt daar niet.`
        : `“${warning.creative}” heeft de verkeerde stand voor “${warning.placement}” en speelt daar niet.`;
  }
}

export const dateTime = (iso: string): string =>
  new Date(iso).toLocaleString('nl-BE', { dateStyle: 'short', timeStyle: 'short' });

/** For a narrow column: only the time when it was today, and else without the year. */
export function shortDateTime(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const time = date.toLocaleTimeString('nl-BE', { timeStyle: 'short' });
  if (date.toDateString() === now.toDateString()) return time;
  return `${date.toLocaleDateString('nl-BE', { day: '2-digit', month: '2-digit' })}, ${time}`;
}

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

export const AI_LANGUAGE_LABELS: Record<AiLanguage, string> = {
  ...{ nl: 'Nederlands', fr: 'Frans', de: 'Duits', en: 'Engels', es: 'Spaans', it: 'Italiaans' },
};

export const API_KEY_ACCESS_LABELS: Record<ApiKeyAccess, string> = {
  read: 'Alleen kijken',
  operate: 'Kijken en bedienen',
};
