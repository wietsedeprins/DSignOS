'use client';

import {
  type AppDetail,
  appLanguageSchema,
  type AppLanguage,
  type AppType,
  type BrowseApp,
  type DrawnApp,
  isBrowsable,
  isDrawn,
  isMusic,
  MAX_AGENDA_DAYS,
  type Publication,
  type ScreenApp,
} from '@dsignos/contracts';
import { type ReactNode, useState } from 'react';
import { type AppDraft, previewOf, type SettingsOf, toSaveApp } from '../lib/app-forms';
import { FEED_PROBLEM_TEXTS, onScreens } from '../lib/labels';
import { TextHelp } from './ai';
import { ApiForm } from './api-form';
import { AppView } from './app-view';
import { AlbumSettings, BrowsePreview, CatalogSettings } from './browse-settings';
import {
  CameraSettings,
  MusicSettings,
  RadioSettings,
  StreamSettings,
  WebPagePreview,
  WebPageSettings,
} from './live-settings';
import { MenuSettings } from './menu-settings';
import { PlaceSearch } from './place-search';
import { TimezoneSelect } from './timezone-select';

const LANGUAGES: Record<AppLanguage, string> = {
  nl: 'Nederlands',
  fr: 'Frans',
  de: 'Duits',
  en: 'Engels',
};

interface Props {
  initial: AppDraft;
  feed: AppDetail['feed'];
  /** Null for an app that does not exist yet. */
  publication: Publication | null;
  /** Always saves, and then also publishes when asked. */
  onSave: (body: object, publish: boolean) => Promise<void>;
}

/** The settings of one app, with beside it how it looks on a screen. */
export function AppForm({ initial, feed, publication, onSave }: Props) {
  const [draft, setDraft] = useState(initial);
  const [problem, setProblem] = useState<string>();
  const [dirty, setDirty] = useState(publication === null);
  const [published, setPublished] = useState(false);
  const change = (changes: Partial<AppDraft>) => {
    setDraft({ ...draft, ...changes });
    setDirty(true);
    setPublished(false);
    setProblem(undefined);
  };
  const set = (changes: object) =>
    change({
      app: { ...draft.app, settings: { ...draft.app.settings, ...changes } } as ScreenApp,
    });
  const { app } = draft;

  return (
    <div className="editor">
      <ApiForm
        errors={{
          PRODUCTS_NOT_PUBLISHED:
            'Je wijzigingen zijn opgeslagen, maar nog niet gepubliceerd. Publiceer eerst je producten: een van deze categorieën staat nog niet op de schermen.',
          409: 'Er zijn al zoveel apps als mogelijk is. Verwijder er eerst een.',
        }}
        bar={(busy) => (
          <div className="publish">
            <p role="status">
              {!publication
                ? 'Sla op om later verder te werken, of publiceer meteen.'
                : published
                  ? 'Gepubliceerd. Schermen die deze app tonen, volgen binnen een minuut.'
                  : onScreens({ ...publication, hasChanges: publication.hasChanges && !dirty })}
              {publication && dirty && ' Je wijzigingen zijn nog niet opgeslagen.'}
            </p>
            {problem && <p role="alert">{problem}</p>}
            <div className="actions">
              <button type="submit" className="secondary" disabled={busy || !dirty}>
                Opslaan
              </button>
              <button
                type="submit"
                name="publish"
                value="yes"
                disabled={busy || !(dirty || publication?.hasChanges)}
              >
                Publiceren
              </button>
            </div>
          </div>
        )}
        onSubmit={async (data) => {
          const body = toSaveApp(draft);
          if (typeof body === 'string') {
            setProblem(body);
            return;
          }
          const publish = data.has('publish');
          await onSave(body, publish);
          setDirty(false);
          setPublished(publish);
        }}
      >
        <label>
          Naam
          <input
            value={draft.name}
            maxLength={120}
            required
            onChange={({ target }) => change({ name: target.value })}
          />
          <small>Alleen voor jezelf, om deze app terug te vinden.</small>
        </label>
        <Settings app={app} set={set} draft={draft} change={change} />
        {(isDrawn(app) || isBrowsable(app)) && <Look look={app.settings} set={set} />}
      </ApiForm>
      {isMusic(app) || app.type === 'camera' ? (
        <Notes feed={feed} isMusic={isMusic(app)} />
      ) : app.type === 'webpage' ? (
        <section className="beside" aria-label="Voorbeeld">
          <h2>Voorbeeld</h2>
          <WebPagePreview settings={app.settings} />
          <Problem feed={feed} />
        </section>
      ) : app.type === 'stream' ? (
        <Notes feed={feed} isMusic={false} />
      ) : (
        <Preview draft={draft} feed={feed} />
      )}
    </div>
  );
}

/** What the server found at the address. */
function Problem({ feed }: { feed: AppDetail['feed'] }) {
  if (!feed?.problem) return null;
  return (
    <p role="alert">
      {FEED_PROBLEM_TEXTS[feed.problem]}
      {feed.data && ' Schermen tonen intussen de laatste gegevens.'}
    </p>
  );
}

function Notes({ feed, isMusic }: { feed: AppDetail['feed']; isMusic: boolean }) {
  return (
    <section className="beside">
      <h2>Zo gebruik je dit</h2>
      {isMusic ? (
        <p>
          Kies deze app als achtergrondmuziek van een afspeellijst of schermindeling. Zolang die
          speelt, zijn video’s en live beeld stil.
        </p>
      ) : (
        <p>
          Zet deze app in een afspeellijst of in een zone. Lukt het beeld niet, dan gaat een
          afspeellijst verder met het volgende.
        </p>
      )}
      <Problem feed={feed} />
      {feed?.fetchedAt && !feed.problem && (
        <p role="status">Het adres is gecontroleerd en werkt.</p>
      )}
    </section>
  );
}

function Look({
  look,
  set,
}: {
  look: (DrawnApp | BrowseApp)['settings'];
  set: (changes: object) => void;
}) {
  const { color, accent, background, language } = look;
  return (
    <fieldset>
      <legend>Uitzicht</legend>
      <div className="checks">
        <Color label="Tekst" value={color} onChange={(value) => set({ color: value })} />
        <Color label="Accent" value={accent} onChange={(value) => set({ accent: value })} />
        {background !== null && (
          <Color
            label="Achtergrond"
            value={background}
            onChange={(value) => set({ background: value })}
          />
        )}
      </div>
      <Check
        label="Zonder achtergrond, zodat je ziet wat erachter staat in een schermindeling"
        value={background === null}
        onChange={(none) => set({ background: none ? null : '#16324f' })}
      />
      <Choice
        label="Taal"
        value={language}
        options={appLanguageSchema.options.map((value) => [value, LANGUAGES[value]])}
        onChange={(value) => set({ language: value })}
      />
    </fieldset>
  );
}

function Preview({ draft, feed }: { draft: AppDraft; feed: AppDetail['feed'] }) {
  const app = previewOf(draft);
  const isMenu = draft.app.type === 'menu';
  const isTouched = isBrowsable(draft.app);
  const isFetched = draft.app.type === 'weather' || draft.app.type === 'agenda';
  const waiting = feed ? 'De gegevens worden opgehaald…' : 'Bewaar de app om de gegevens te zien.';
  return (
    <section className="beside" aria-label="Voorbeeld">
      <h2>Voorbeeld</h2>
      <div className="screen landscape">
        {app ? (
          isBrowsable(app) ? (
            <BrowsePreview app={app} />
          ) : (
            <AppView
              app={app}
              feed={feed}
              empty={isFetched ? waiting : 'Er is nu niets te tonen.'}
            />
          )
        ) : (
          <p>Vul de velden in om een voorbeeld te zien.</p>
        )}
      </div>
      {app && (
        <div className={isMenu || isTouched ? 'screen portrait' : 'screen strip'}>
          {isBrowsable(app) ? (
            <BrowsePreview app={app} />
          ) : (
            <AppView app={app} feed={feed} empty="" />
          )}
        </div>
      )}
      <small>
        {isTouched
          ? 'Klik erin om te bladeren, zoals op een aanraakscherm. Na een minuut zonder aanraking begint het opnieuw.'
          : isMenu
            ? 'Op een liggend en op een staand scherm. Zijn de letters te klein, verdeel de kaart dan over meer apps.'
            : 'Op een heel scherm, en in een smalle zone van een schermindeling.'}
      </small>
      <Problem feed={feed} />
    </section>
  );
}

// ---- Settings per app ---------------------------------------------------------------------------

interface SettingsProps {
  app: ScreenApp;
  set: (changes: object) => void;
  draft: AppDraft;
  change: (changes: Partial<AppDraft>) => void;
}

function Settings({ app, set, draft, change }: SettingsProps) {
  switch (app.type) {
    case 'clock':
      return <ClockSettings settings={app.settings} set={set} />;
    case 'countdown':
      return <CountdownSettings settings={app.settings} set={set} />;
    case 'text':
      return (
        <>
          <Title value={app.settings.title} set={set} />
          <Lines
            label="Tekst"
            value={app.settings.body}
            maxLength={2_000}
            onChange={(body) => set({ body })}
          />
          <TextHelp text={app.settings.body} maxLength={2_000} onUse={(body) => set({ body })} />
          <Choice
            label="Uitlijning"
            value={app.settings.align}
            options={[
              ['left', 'Links'],
              ['center', 'Midden'],
              ['right', 'Rechts'],
            ]}
            onChange={(align) => set({ align })}
          />
        </>
      );
    case 'ticker':
      return (
        <>
          <Lines
            label="Berichten"
            hint="Elk bericht op een nieuwe regel."
            value={app.settings.lines.join('\n')}
            onChange={(text) => set({ lines: text.split('\n') })}
          />
          <TextHelp
            text={app.settings.lines.join('\n')}
            maxLength={2_000}
            onUse={(text) => set({ lines: text.split('\n') })}
          />
          <Choice
            label="Snelheid"
            value={app.settings.speed}
            options={[
              ['slow', 'Traag'],
              ['normal', 'Gewoon'],
              ['fast', 'Snel'],
            ]}
            onChange={(speed) => set({ speed })}
          />
        </>
      );
    case 'qr':
      return (
        <>
          <label>
            Adres of tekst in de code
            <input
              value={app.settings.content}
              placeholder="https://"
              maxLength={500}
              required
              onChange={({ target }) => set({ content: target.value })}
            />
          </label>
          <Title
            value={app.settings.title}
            set={set}
            hint="Zeg erbij wat mensen te zien krijgen."
          />
        </>
      );
    case 'wifi':
      return <WifiSettings settings={app.settings} set={set} />;
    case 'weather':
      return (
        <>
          {draft.place && (
            <label>
              Naam op het scherm
              <input
                value={draft.place.name}
                maxLength={120}
                required
                onChange={({ target }) =>
                  draft.place && change({ place: { ...draft.place, name: target.value } })
                }
              />
            </label>
          )}
          <PlaceSearch
            onPick={({ name, latitude, longitude }) =>
              change({ place: { name, latitude, longitude } })
            }
          />
          <Choice
            label="Wat tonen"
            value={app.settings.show}
            options={[
              ['now', 'Het weer van nu'],
              ['hours', 'De komende uren'],
              ['days', 'De komende dagen'],
            ]}
            onChange={(show) => set({ show })}
          />
        </>
      );
    case 'agenda':
      return (
        <AgendaSettings
          settings={app.settings}
          set={set}
          url={draft.url}
          onUrl={(url) => change({ url })}
        />
      );
    case 'menu':
      return <MenuSettings settings={app.settings} set={set} />;
    case 'catalog':
      return <CatalogSettings settings={app.settings} set={set} />;
    case 'album':
      return <AlbumSettings settings={app.settings} set={set} />;
    case 'webpage':
      return <WebPageSettings settings={app.settings} set={set} />;
    case 'stream':
      return <StreamSettings settings={app.settings} set={set} />;
    case 'camera':
      return <CameraSettings settings={app.settings} set={set} />;
    case 'radio':
      return <RadioSettings settings={app.settings} set={set} />;
    case 'music':
      return <MusicSettings settings={app.settings} set={set} />;
  }
}

export interface Of<T extends AppType> {
  settings: SettingsOf<T>;
  set: (changes: object) => void;
}

function ClockSettings({ settings, set }: Of<'clock'>) {
  const { face, show, seconds, timezone, title } = settings;
  return (
    <>
      <Choice
        label="Wat tonen"
        value={show}
        options={[
          ['both', 'Tijd en datum'],
          ['time', 'Alleen de tijd'],
          ['date', 'Alleen de datum'],
        ]}
        onChange={(value) => set({ show: value })}
      />
      {show !== 'date' && (
        <>
          <Choice
            label="Soort klok"
            value={face}
            options={[
              ['digital', 'Cijfers'],
              ['analog', 'Wijzers'],
            ]}
            onChange={(value) => set({ face: value })}
          />
          <Check label="Met seconden" value={seconds} onChange={(on) => set({ seconds: on })} />
        </>
      )}
      <Check
        label="In een andere tijdzone dan het scherm"
        value={timezone !== null}
        onChange={(on) => set({ timezone: on ? 'Europe/London' : null })}
      />
      {timezone !== null && (
        <label>
          Tijdzone
          <TimezoneSelect
            name="timezone"
            value={timezone}
            onChange={(value) => set({ timezone: value })}
          />
        </label>
      )}
      <Title value={title} set={set} hint="Bijvoorbeeld de naam van een stad." />
    </>
  );
}

function CountdownSettings({ settings, set }: Of<'countdown'>) {
  const { title, direction, at, timezone, seconds, message } = settings;
  return (
    <>
      <Choice
        label="Richting"
        value={direction}
        options={[
          ['down', 'Aftellen tot een moment'],
          ['up', 'Optellen sinds een moment'],
        ]}
        onChange={(value) => set({ direction: value })}
      />
      <label>
        Moment
        <input
          type="datetime-local"
          value={at}
          min="2000-01-01T00:00"
          max="2099-12-31T23:59"
          required
          onChange={({ target }) => set({ at: target.value })}
        />
      </label>
      <label>
        Tijdzone
        <TimezoneSelect
          name="timezone"
          value={timezone}
          onChange={(value) => set({ timezone: value })}
        />
      </label>
      <Title value={title} set={set} hint="Bijvoorbeeld: Nog tot de opening." />
      <Check label="Met seconden" value={seconds} onChange={(on) => set({ seconds: on })} />
      {direction === 'down' && (
        <label>
          Tekst na afloop
          <input
            value={message}
            maxLength={200}
            onChange={({ target }) => set({ message: target.value })}
          />
          <small>Laat dit leeg om de app na afloop te verbergen.</small>
        </label>
      )}
    </>
  );
}

function WifiSettings({ settings, set }: Of<'wifi'>) {
  const { title, ssid, security, password, hidden, showPassword } = settings;
  return (
    <>
      <p>
        Iedereen die het scherm ziet, kan hiermee op dit netwerk. Gebruik dus je gastennetwerk, en
        niet het netwerk van je kassa.
      </p>
      <label>
        Naam van het netwerk
        <input
          value={ssid}
          maxLength={32}
          required
          onChange={({ target }) => set({ ssid: target.value })}
        />
      </label>
      <Choice
        label="Beveiliging"
        value={security}
        options={[
          ['wpa', 'Met wachtwoord'],
          ['open', 'Zonder wachtwoord'],
        ]}
        onChange={(value) => set({ security: value })}
      />
      {security === 'wpa' && (
        <>
          <label>
            Wachtwoord
            <input
              value={password}
              autoComplete="off"
              minLength={8}
              maxLength={63}
              required
              onChange={({ target }) => set({ password: target.value })}
            />
          </label>
          <Check
            label="Het wachtwoord ook in letters tonen"
            value={showPassword}
            onChange={(on) => set({ showPassword: on })}
          />
        </>
      )}
      <Check
        label="Het netwerk is verborgen"
        value={hidden}
        onChange={(on) => set({ hidden: on })}
      />
      <Title value={title} set={set} />
    </>
  );
}

function AgendaSettings({
  settings,
  set,
  url,
  onUrl,
}: Of<'agenda'> & { url: string; onUrl: (url: string) => void }) {
  const { title, days, maxEvents, showLocation } = settings;
  return (
    <>
      <label>
        Adres van de agenda
        <input
          value={url}
          placeholder="https://…/basic.ics"
          autoComplete="off"
          maxLength={2_000}
          required
          onChange={({ target }) => onUrl(target.value)}
        />
        <small>
          Google: Instellingen van de agenda, onderaan “Geheim adres in iCal-indeling”. Outlook:
          Gedeelde agenda’s, “Een agenda publiceren”, de ICS-link. Schermen tonen de titel, het uur
          en de plaats van elke activiteit. Wat als privé is gemarkeerd, blijft weg.
        </small>
      </label>
      <Title value={title} set={set} hint="Bijvoorbeeld: Deze week." />
      <Amount
        label="Aantal dagen vooruit"
        value={days}
        max={MAX_AGENDA_DAYS}
        onChange={(value) => set({ days: value })}
      />
      <Amount
        label="Hoogstens zoveel activiteiten"
        value={maxEvents}
        max={20}
        onChange={(value) => set({ maxEvents: value })}
      />
      <Check
        label="De plaats erbij tonen"
        value={showLocation}
        onChange={(on) => set({ showLocation: on })}
      />
    </>
  );
}

// ---- Fields ---------------------------------------------------------------------------------------

interface FieldProps<T> {
  label: string;
  value: T;
  onChange: (value: T) => void;
}

export function Title({
  value,
  set,
  hint,
}: {
  value: string;
  set: Of<'text'>['set'];
  hint?: string;
}) {
  return (
    <label>
      Titel op het scherm
      <input value={value} maxLength={80} onChange={({ target }) => set({ title: target.value })} />
      {hint && <small>{hint}</small>}
    </label>
  );
}

function Lines({
  label,
  value,
  onChange,
  hint,
  maxLength,
}: FieldProps<string> & { hint?: string; maxLength?: number }) {
  return (
    <label>
      {label}
      <textarea
        rows={4}
        value={value}
        maxLength={maxLength}
        onChange={({ target }) => onChange(target.value)}
      />
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: FieldProps<T> & { options: [value: T, label: ReactNode][] }) {
  return (
    <label>
      {label}
      <select value={value} onChange={({ target }) => onChange(target.value as T)}>
        {options.map(([option, text]) => (
          <option key={option} value={option}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Check({ label, value, onChange }: FieldProps<boolean>) {
  return (
    <label className="check">
      <input type="checkbox" checked={value} onChange={({ target }) => onChange(target.checked)} />
      {label}
    </label>
  );
}

function Color({ label, value, onChange }: FieldProps<string>) {
  return (
    <label className="inline">
      <input type="color" value={value} onChange={({ target }) => onChange(target.value)} />
      {label}
    </label>
  );
}

export function Amount({
  label,
  value,
  min = 1,
  max,
  hint,
  onChange,
}: FieldProps<number> & { min?: number; max: number; hint?: string }) {
  return (
    <label>
      {label}
      <input
        type="number"
        min={min}
        max={max}
        required
        value={Number.isNaN(value) ? '' : value}
        onChange={({ target }) => onChange(target.valueAsNumber)}
      />
      {hint && <small>{hint}</small>}
    </label>
  );
}
