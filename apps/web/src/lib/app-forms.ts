import {
  type AppDetail,
  type AppOf,
  type AppType,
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
  }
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
  return data ?? problemOf(app.type, String(error.issues[0]?.path.at(-1) ?? ''));
}

function problemOf(type: AppType, field: string): string {
  if (type === 'text') return 'Vul een titel of een tekst in.';
  if (field === 'password') return 'Een wifi-wachtwoord heeft minstens 8 tekens.';
  if (field === 'url') return 'Vul een adres in dat begint met https:// of webcal://.';
  if (field === 'categoryIds') return 'Kies minstens één categorie.';
  if (field === 'lines') return 'Vul minstens één bericht in, van hoogstens 300 tekens.';
  return 'Controleer wat je hebt ingevuld.';
}

export type SettingsOf<T extends AppType> = AppOf<T>['settings'];
