import {
  type AppDetail,
  type AppOf,
  type AppType,
  isYouTube,
  type SaveApp,
  saveAppSchema,
  type ScreenApp,
  screenAppSchema,
} from '@dsignos/contracts';

/** What the form holds. It can be incomplete, such as a wifi network without a name. */
export interface AppDraft {
  name: string;
  app: ScreenApp;
  place: { name: string; latitude: number; longitude: number } | null;
  url: string;
}

const LOOK = {
  language: 'nl',
  color: '#ffffff',
  accent: '#ffc845',
  background: '#16324f',
} as const;

/** A sensible start, so that little has to be filled in. */
function defaults(type: AppType, timezone: string): ScreenApp {
  switch (type) {
    case 'clock': {
      const settings = { face: 'digital', show: 'both', seconds: false } as const;
      return { type, settings: { ...LOOK, ...settings, timezone: null, title: '' } };
    }
    case 'countdown': {
      const settings = { title: '', direction: 'down', at: '', seconds: true } as const;
      return { type, settings: { ...LOOK, ...settings, timezone, message: '' } };
    }
    case 'text':
      return { type, settings: { ...LOOK, title: '', body: '', align: 'center' } };
    case 'ticker':
      return { type, settings: { ...LOOK, lines: [], speed: 'normal' } };
    case 'qr':
      return { type, settings: { ...LOOK, content: '', title: '' } };
    case 'wifi': {
      const settings = { title: 'Gratis wifi', ssid: '', security: 'wpa', password: '' } as const;
      return { type, settings: { ...LOOK, ...settings, hidden: false, showPassword: true } };
    }
    case 'weather':
      return { type, settings: { ...LOOK, show: 'now' } };
    case 'agenda': {
      const settings = { title: '', days: 7, maxEvents: 5, showLocation: true };
      return { type, settings: { ...LOOK, ...settings } };
    }
    case 'menu': {
      const settings = { title: '', categoryIds: [], columns: 2, soldOut: 'strike' } as const;
      return {
        type,
        settings: {
          ...{ ...LOOK, ...settings, categoryIds: [] },
          ...{ showDescriptions: true, showAllergens: true },
        },
      };
    }
    case 'catalog': {
      const settings = { title: '', showPrices: true, showAllergens: true } as const;
      return { type, settings: { ...LOOK, ...settings, categoryIds: [], soldOut: 'strike' } };
    }
    case 'album':
      return { type, settings: { ...LOOK, background: '#000000', mediaIds: [], autoSeconds: 0 } };
    case 'webpage':
      return { type, settings: { url: '', zoom: 100, top: 0, refreshMinutes: 60 } };
    case 'stream':
      return { type, settings: { url: '', fit: 'contain', sound: false } };
    case 'camera':
      return { type, settings: { device: '', fit: 'contain', sound: false } };
    case 'radio':
      return { type, settings: { url: '' } };
    case 'music':
      return { type, settings: { mediaIds: [], shuffle: true } };
  }
}

/** The address in the code to embed something, as websites offer it, or the text itself. */
export function addressIn(text: string): string {
  const [, found] = /<iframe[^>]*?\ssrc=["']([^"']+)["']/i.exec(text) ?? [];
  if (!found) return text;
  const address = found.replaceAll('&amp;', '&');
  return address.startsWith('//') ? `https:${address}` : address;
}

export const newDraft = (type: AppType, name: string, timezone: string): AppDraft => ({
  ...{ name, app: defaults(type, timezone), place: null, url: '' },
});

export const draftOf = ({ name, app, source }: AppDetail): AppDraft => ({
  ...{ name, app },
  place: source && 'latitude' in source ? source : null,
  url: source && 'url' in source ? source.url : '',
});

/** While somebody types, a ticker can hold empty lines. */
function cleaned(app: ScreenApp): ScreenApp {
  if (app.type !== 'ticker') return app;
  const lines = app.settings.lines.map((line) => line.trim()).filter(Boolean);
  return { type: 'ticker', settings: { ...app.settings, lines } };
}

/** What a screen would show, or null while something is still missing. */
export const previewOf = ({ app }: AppDraft): ScreenApp | null =>
  screenAppSchema.safeParse(cleaned(app)).data ?? null;

/** What to send, or what somebody still has to do. */
export function toSaveApp({ name, app, place, url }: AppDraft): SaveApp | string {
  if (app.type === 'weather' && !place) return 'Kies eerst een plaats.';
  const source =
    app.type === 'weather' ? { source: place } : app.type === 'agenda' ? { source: { url } } : {};
  const { data, error } = saveAppSchema.safeParse({ name, ...cleaned(app), ...source });
  if (data) return data;
  if ('url' in app.settings && isYouTube(app.settings.url)) return YOUTUBE_TEXT;
  return problemOf(app.type, String(error.issues[0]?.path.at(-1) ?? ''));
}

const YOUTUBE_TEXT =
  'YouTube laat niet toe dat je zijn video’s in het openbaar toont. Upload je eigen video bij Media.';

function problemOf(type: AppType, field: string): string {
  if (field === 'url' && type !== 'agenda') {
    return 'Vul een openbaar adres in dat begint met https://, zonder gebruikersnaam of wachtwoord.';
  }
  if (type === 'music') return 'Kies minstens één muziekbestand.';
  if (type === 'album') return 'Kies minstens één afbeelding.';
  if (type === 'text') return 'Vul een titel of een tekst in.';
  if (field === 'password') return 'Een wifi-wachtwoord heeft minstens 8 tekens.';
  if (field === 'url') return 'Vul een adres in dat begint met https:// of webcal://.';
  if (field === 'categoryIds') return 'Kies minstens één categorie.';
  if (field === 'lines') return 'Vul minstens één bericht in, van hoogstens 300 tekens.';
  return 'Controleer wat je hebt ingevuld.';
}

export type SettingsOf<T extends AppType> = AppOf<T>['settings'];
