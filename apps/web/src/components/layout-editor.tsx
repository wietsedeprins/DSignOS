'use client';

import {
  type App,
  appSchema,
  type Brand,
  type Element,
  isElement,
  isMusic,
  type LayoutDetail,
  type Lock,
  lockSchema,
  MAX_ELEMENTS,
  MAX_ZONES,
  MIN_ELEMENT_SIZE,
  MIN_ZONE_SIZE,
  type Orientation,
  orientationSchema,
  pageSchema,
  type Playlist,
  playlistSchema,
  readableOn,
  type Zone,
} from '@dsignos/contracts';
import Link from 'next/link';
import { type KeyboardEvent, type PointerEvent, useCallback, useRef, useState } from 'react';
import { callApi, fetchAll } from '../lib/api';
import { APP_LABELS, byName, LOCK_LABELS, ORIENTATION_LABELS } from '../lib/labels';
import { orientationOf, type Size, toSaveZones } from '../lib/layouts';
import { TranslateAll } from './ai';
import { ShapeFields, TextFields } from './element-fields';
import { frameOf, LayoutPreview, placeOf, ZoneView } from './layout-canvas';
import { MediaPicker } from './media-picker';
import { MusicChoice } from './music-choice';
import { NumberInput } from './number-input';
import { PublishBar } from './publish-bar';
import { Loaded, useResource } from './resource';
import { ColorField } from './style-fields';
import { useTenant } from './tenant';
import { TouchFields } from './touch-fields';

/** Dragging and the arrow keys move in steps, so that edges line up. */
const STEP = 10;
const playlistPages = pageSchema(playlistSchema);
const appPages = pageSchema(appSchema);

type Place = Pick<Zone, 'x' | 'y' | 'width' | 'height'>;

const between = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

/** The nearest place that lies completely on the canvas. */
function fitOnCanvas({ x, y, width, height, content }: Zone, canvas: Size): Place {
  const smallest = isElement(content) ? MIN_ELEMENT_SIZE : MIN_ZONE_SIZE;
  const size = {
    width: between(Math.round(width) || 0, smallest, canvas.width),
    height: between(Math.round(height) || 0, smallest, canvas.height),
  };
  return {
    ...size,
    x: between(Math.round(x) || 0, 0, canvas.width - size.width),
    y: between(Math.round(y) || 0, 0, canvas.height - size.height),
  };
}

const kindOf = ({ content }: Zone): string => {
  if (content?.type === 'text') return 'Tekst';
  return content?.type === 'shape' ? 'Vorm' : 'Zone';
};

/** Changes when the draft does. A new name or a renewed address of a picture makes no difference. */
export function draftKey(layout: LayoutDetail): string {
  const { zones, background, musicAppId, idleSeconds, published, hasChanges } = layout;
  const draft = [toSaveZones(zones), background, musicAppId, idleSeconds];
  return JSON.stringify([...draft, published, hasChanges]);
}

interface Props {
  layout: LayoutDetail;
  brand: Brand;
  path: string;
  onChange: () => void;
}

export function LayoutEditor({ layout, brand, path, onChange }: Props) {
  const { tenant, can } = useTenant();
  const mayDesign = can('design:manage');
  const size: Size = { width: layout.width, height: layout.height };
  const orientation = orientationOf(size);
  const [zones, setZones] = useState(layout.zones);
  const [background, setBackground] = useState(layout.background);
  const [musicAppId, setMusicAppId] = useState(layout.musicAppId);
  const [idleSeconds, setIdleSeconds] = useState(layout.idleSeconds);
  const [selected, setSelected] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [screen, setScreen] = useState<Orientation>(orientation);
  const zone = zones[selected];
  const elements = zones.filter(({ content }) => isElement(content)).length;
  const hasLocks = zones.some(({ lock }) => lock !== 'none');
  /** What this user may not change of a part. The API checks it again. */
  const lockOf = ({ lock }: Zone): Lock => (mayDesign ? 'none' : lock);

  const change = (next: Zone[]) => {
    setZones(next);
    setDirty(true);
  };
  const changeZone = (index: number, changes: Partial<Zone>) =>
    change(
      zones.map((it, position) => {
        if (position !== index) return it;
        const next = { ...it, ...changes };
        return { ...next, ...fitOnCanvas(next, size) };
      }),
    );
  const translatable = zones.flatMap((it) =>
    it.content?.type === 'text' && lockOf(it) !== 'all' ? [it.content.text] : [],
  );
  const translate = (translated: Map<string, string>) => {
    // From what is there now, because somebody can go on working while the AI is busy.
    setZones((now) =>
      now.map((it) => {
        if (it.content?.type !== 'text' || lockOf(it) === 'all') return it;
        const text = translated.get(it.content.text) ?? it.content.text;
        return { ...it, content: { ...it.content, text } };
      }),
    );
    setDirty(true);
  };
  const reorder = (to: number) => {
    const next = [...zones];
    next.splice(to, 0, ...next.splice(selected, 1));
    change(next);
    setSelected(to);
  };
  const add = (added: Zone) => {
    change([...zones, { ...added, ...fitOnCanvas(added, size) }]);
    setSelected(zones.length);
  };
  const addZone = () => {
    const nth = zones.length - elements + 1;
    // The first one fills the screen. Later ones are smaller, so that everything stays visible.
    const part = zones.length === 0 ? 1 : 0.4;
    add({
      ...{ name: `Zone ${nth}`, x: 0, y: 0, width: size.width * part, height: size.height * part },
      ...{ fit: 'contain', lock: 'none', action: null, content: null },
    });
  };
  const addElement = (content: Element) => {
    const name = `${content.type === 'text' ? 'Tekst' : 'Vorm'} ${elements + 1}`;
    const width = content.type === 'text' ? size.width * 0.6 : size.height * 0.3;
    const height = size.height * (content.type === 'text' ? 0.2 : 0.3);
    const [x, y] = [(size.width - width) / 2, (size.height - height) / 2];
    add({ name, x, y, width, height, fit: 'contain', lock: 'none', action: null, content });
  };

  return (
    <>
      <PublishBar
        publication={layout}
        dirty={dirty}
        isTemplate={layout.isTemplate}
        errors={{
          400: 'Controleer de onderdelen. Misschien is media, een app, een lettertype of een afspeellijst intussen verwijderd.',
          403: 'Een deel van deze schermindeling is vergrendeld door een beheerder.',
          LAYOUT_IN_LAYOUT:
            'Een van deze afspeellijsten bevat zelf een schermindeling, en kan dus niet in een zone staan.',
          APPS_NOT_PUBLISHED:
            'Publiceer eerst de apps in deze schermindeling, ook de muziek. Je wijzigingen zijn wel opgeslagen.',
          409: 'Elke zone moet inhoud hebben, en een afspeellijst in een zone moet zelf al gepubliceerd zijn. Je wijzigingen zijn wel opgeslagen.',
        }}
        onSave={async () => {
          const body = { background, musicAppId, idleSeconds, zones: toSaveZones(zones) };
          await callApi(path, 'PATCH', body, tenant.id);
          setDirty(false);
        }}
        onPublish={async () => {
          await callApi(`${path}/publish`, 'POST', undefined, tenant.id);
        }}
        onDone={onChange}
      />
      <div className="editor">
        <div>
          <EditableCanvas
            {...{ zones, background, size, selected }}
            isFixed={(index) => lockOf(zones[index]!) !== 'none'}
            onSelect={setSelected}
            onPlace={changeZone}
          />
          <div className="actions">
            <button type="button" disabled={zones.length - elements >= MAX_ZONES} onClick={addZone}>
              Zone toevoegen
            </button>
            <button
              type="button"
              className="secondary"
              disabled={elements >= MAX_ELEMENTS}
              onClick={() =>
                addElement({
                  ...{ type: 'text', text: 'Jouw tekst', font: brand.headingFont },
                  ...{ size: Math.round(size.height * 0.1), bold: true, italic: false },
                  ...{ color: readableOn(background), background: null },
                  ...{ align: 'center', vertical: 'middle' },
                })
              }
            >
              Tekst toevoegen
            </button>
            <button
              type="button"
              className="secondary"
              disabled={elements >= MAX_ELEMENTS}
              onClick={() =>
                addElement({
                  ...{ type: 'shape', shape: 'rectangle', opacity: 100, radius: 0 },
                  color: brand.colors[0] ?? '#5b8cff',
                })
              }
            >
              Vorm toevoegen
            </button>
          </div>
          <TranslateAll texts={translatable} maxLength={1000} onUse={translate} />
          <ColorField
            label="Achtergrond"
            value={background}
            colors={brand.colors}
            disabled={hasLocks && !mayDesign}
            onChange={(color) => {
              setBackground(color);
              setDirty(true);
            }}
          />
          <MusicChoice
            value={musicAppId}
            onChange={(appId) => {
              setMusicAppId(appId);
              setDirty(true);
            }}
          />
          <label>
            Seconden zonder aanraking
            <NumberInput
              min={5}
              max={3_600}
              value={idleSeconds}
              onChange={(value) => {
                setIdleSeconds(value);
                setDirty(true);
              }}
            />
            <small>
              Opent iemand deze indeling door iets aan te raken, dan gaat het scherm na deze tijd
              terug naar de planning.
            </small>
          </label>
        </div>
        {zone ? (
          <div className="fields">
            {zones.length > 1 && (
              <label>
                Kies een onderdeel
                <select
                  value={selected}
                  onChange={({ target }) => setSelected(Number(target.value))}
                >
                  {zones
                    .map((it, index) => (
                      <option key={index} value={index}>
                        {it.name}
                      </option>
                    ))
                    // As on the screen: what is in front comes first.
                    .reverse()}
                </select>
              </label>
            )}
            <fieldset key={`${selected} ${zones.length}`}>
              <legend>Gekozen onderdeel</legend>
              <ZoneFields
                zone={zone}
                brand={brand}
                index={selected}
                count={zones.length}
                lock={lockOf(zone)}
                mayLock={mayDesign}
                onChange={(changes) => changeZone(selected, changes)}
                onReorder={reorder}
                onCopy={
                  isElement(zone.content) && elements < MAX_ELEMENTS
                    ? () =>
                        add({
                          ...{ ...zone, name: `${zone.name.slice(0, 110)} kopie`, lock: 'none' },
                          ...{ x: zone.x + 40, y: zone.y + 40 },
                        })
                    : undefined
                }
                onRemove={() => {
                  change(zones.filter((_, index) => index !== selected));
                  setSelected(Math.max(0, selected - 1));
                }}
              />
            </fieldset>
          </div>
        ) : (
          <p>
            Voeg een onderdeel toe om te beginnen: een zone voor een foto, video, afspeellijst of
            app, een tekst of een vorm.
          </p>
        )}
      </div>
      <section>
        <div className="heading">
          <h2>Voorbeeld</h2>
          <label className="inline">
            Scherm
            <select
              value={screen}
              onChange={({ target }) => setScreen(orientationSchema.parse(target.value))}
            >
              {orientationSchema.options.map((value) => (
                <option key={value} value={value}>
                  {ORIENTATION_LABELS[value]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <LayoutPreview {...{ zones, background, ...size, screen }} />
        {screen !== orientation && (
          <p>
            Deze indeling is {ORIENTATION_LABELS[orientation]}. Op dit scherm blijven er zwarte
            balken over.
          </p>
        )}
      </section>
    </>
  );
}

interface CanvasProps {
  zones: Zone[];
  background: string;
  size: Size;
  selected: number;
  /** Whether this user may not move it. */
  isFixed: (index: number) => boolean;
  onSelect: (index: number) => void;
  onPlace: (index: number, place: Partial<Place>) => void;
}

function EditableCanvas(props: CanvasProps) {
  const { zones, background, size, selected, isFixed, onSelect, onPlace } = props;
  const canvas = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; place: Place; resize: boolean }>(null);

  const begin = (event: PointerEvent<HTMLElement>, index: number, resize: boolean) => {
    const place = zones[index];
    if (!place || event.button !== 0) return;
    event.stopPropagation();
    onSelect(index);
    if (isFixed(index)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, place, resize };
  };
  const continueDrag = (event: PointerEvent<HTMLElement>, index: number) => {
    if (!drag.current || !canvas.current) return;
    event.stopPropagation();
    const { x, y, place, resize } = drag.current;
    const scale = size.width / canvas.current.clientWidth;
    const snap = (value: number) => Math.round(value / STEP) * STEP;
    const [right, down] = [(event.clientX - x) * scale, (event.clientY - y) * scale];
    if (resize) {
      onPlace(index, {
        width: Math.min(snap(place.width + right), size.width - place.x),
        height: Math.min(snap(place.height + down), size.height - place.y),
      });
    } else onPlace(index, { x: snap(place.x + right), y: snap(place.y + down) });
  };
  const end = () => {
    drag.current = null;
  };
  const press = (event: KeyboardEvent, index: number) => {
    const place = zones[index];
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
      event.key
    ];
    if (!place || !step) return;
    event.preventDefault();
    if (isFixed(index)) return;
    const [right = 0, down = 0] = step;
    onPlace(index, { x: place.x + right * STEP, y: place.y + down * STEP });
  };

  return (
    <div className="screen" style={frameOf(size)}>
      <div ref={canvas} className="canvas editable" style={{ background }}>
        {zones.map((zone, index) => (
          <div
            key={index}
            className="zone"
            role="button"
            tabIndex={0}
            aria-label={`${kindOf(zone)} ${zone.name}`}
            aria-pressed={index === selected}
            data-fixed={isFixed(index) || undefined}
            style={placeOf(zone, size)}
            onFocus={() => onSelect(index)}
            onKeyDown={(event) => press(event, index)}
            onPointerDown={(event) => begin(event, index, false)}
            onPointerMove={(event) => continueDrag(event, index)}
            onPointerUp={end}
            onPointerCancel={end}
          >
            <ZoneView zone={zone} />
            {index === selected && !isFixed(index) && (
              <span
                className="handle"
                onPointerDown={(event) => begin(event, index, true)}
                onPointerMove={(event) => continueDrag(event, index)}
                onPointerUp={end}
                onPointerCancel={end}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

const PLACE_LABELS: [keyof Place, string][] = [
  ['x', 'Van links'],
  ['y', 'Van boven'],
  ['width', 'Breedte'],
  ['height', 'Hoogte'],
];

interface FieldsProps {
  zone: Zone;
  brand: Brand;
  index: number;
  count: number;
  /** What this user may not change. */
  lock: Lock;
  mayLock: boolean;
  onChange: (changes: Partial<Zone>) => void;
  onReorder: (to: number) => void;
  onCopy: (() => void) | undefined;
  onRemove: () => void;
}

function ZoneFields(props: FieldsProps) {
  const { zone, brand, index, count, lock, mayLock } = props;
  const { onChange, onReorder, onCopy, onRemove } = props;
  const { has } = useTenant();
  const { content } = zone;
  const isFixed = lock !== 'none';
  return (
    <>
      {isFixed && (
        <p role="note">
          {lock === 'all'
            ? 'Een beheerder heeft dit onderdeel vergrendeld.'
            : 'Een beheerder heeft de plaats en het uitzicht vergrendeld. De inhoud kun je wel aanpassen.'}
        </p>
      )}
      <label>
        {isElement(content) ? 'Naam van het onderdeel' : 'Naam van de zone'}
        <input
          value={zone.name}
          maxLength={120}
          disabled={isFixed}
          onChange={({ target }) => onChange({ name: target.value })}
        />
      </label>
      {content?.type === 'text' ? (
        <TextFields
          text={content}
          brand={brand}
          locked={{ look: isFixed, words: lock === 'all' }}
          onChange={(text) => onChange({ content: text })}
        />
      ) : content?.type === 'shape' ? (
        <ShapeFields
          shape={content}
          colors={brand.colors}
          locked={isFixed}
          onChange={(shape) => onChange({ content: shape })}
        />
      ) : (
        <ContentFields zone={zone} lock={lock} onChange={onChange} />
      )}
      <div className="columns even">
        {PLACE_LABELS.map(([side, label]) => (
          <label key={side}>
            {label}
            <NumberInput
              min={0}
              value={zone[side]}
              disabled={isFixed}
              onChange={(value) => onChange({ [side]: value })}
            />
          </label>
        ))}
      </div>
      {(has('interactive') || zone.action) && (
        <TouchFields zone={zone} disabled={isFixed} onChange={(action) => onChange({ action })} />
      )}
      {mayLock && (
        <label>
          Wat mogen redacteurs hieraan wijzigen
          <select
            value={zone.lock}
            onChange={({ target }) => onChange({ lock: lockSchema.parse(target.value) })}
          >
            {lockSchema.options.map((value) => (
              <option key={value} value={value}>
                {LOCK_LABELS[value]}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="actions">
        <button
          type="button"
          className="secondary"
          disabled={isFixed || index === count - 1}
          onClick={() => onReorder(index + 1)}
        >
          Naar voren
        </button>
        <button
          type="button"
          className="secondary"
          disabled={isFixed || index === 0}
          onClick={() => onReorder(index - 1)}
        >
          Naar achteren
        </button>
        {onCopy && (
          <button type="button" className="secondary" onClick={onCopy}>
            Kopiëren
          </button>
        )}
        <button type="button" className="danger" disabled={isFixed} onClick={onRemove}>
          {isElement(content) ? 'Onderdeel verwijderen' : 'Zone verwijderen'}
        </button>
      </div>
    </>
  );
}

/** What is in a zone: media, a playlist or an app. */
function ContentFields({ zone, lock, onChange }: Pick<FieldsProps, 'zone' | 'lock' | 'onChange'>) {
  const { tenant } = useTenant();
  const { content } = zone;
  // The kind that was chosen, while the content itself still has to be chosen.
  const [kind, setKind] = useState<string>(content?.type ?? '');
  const [choosing, setChoosing] = useState(content?.type !== 'media');
  const playlists = useResource(
    useCallback(() => fetchAll('/playlists', playlistPages, tenant.id), [tenant.id]),
  );
  const apps = useResource(useCallback(() => fetchAll('/apps', appPages, tenant.id), [tenant.id]));
  if (lock === 'all') return null;
  return (
    <>
      <label>
        Inhoud
        <select
          value={kind}
          onChange={({ target }) => {
            setKind(target.value);
            setChoosing(true);
            onChange({ content: null });
          }}
        >
          <option value="">Nog niets</option>
          <option value="media">Afbeelding of video</option>
          <option value="playlist">Afspeellijst</option>
          <option value="app">App</option>
        </select>
      </label>
      {kind === 'playlist' && (
        <Loaded resource={playlists}>
          {(all) => (
            <PlaylistChoice
              playlists={all}
              value={content?.type === 'playlist' ? content.id : ''}
              onChange={(playlist) =>
                onChange({
                  content: playlist && {
                    type: 'playlist',
                    id: playlist.id,
                    name: playlist.name,
                    cover: null,
                  },
                })
              }
            />
          )}
        </Loaded>
      )}
      {kind === 'app' && (
        <Loaded resource={apps}>
          {(all) => (
            <AppChoice
              apps={all.filter(({ app }) => !isMusic(app))}
              value={content?.type === 'app' ? content.app.id : ''}
              onChange={(app) => onChange({ content: app && { type: 'app', app } })}
            />
          )}
        </Loaded>
      )}
      {kind === 'media' &&
        (choosing ? (
          <MediaPicker
            onPick={(media) => {
              onChange({ content: { type: 'media', media } });
              setChoosing(false);
            }}
          />
        ) : (
          <div className="actions">
            <span className="file">{content?.type === 'media' && content.media.name}</span>
            <button type="button" className="secondary" onClick={() => setChoosing(true)}>
              Andere media kiezen
            </button>
          </div>
        ))}
      {kind !== 'app' && lock === 'none' && (
        <label>
          Als de verhouding niet past
          <select
            value={zone.fit}
            onChange={({ target }) => onChange({ fit: target.value as Zone['fit'] })}
          >
            <option value="contain">Alles tonen, met lege randen</option>
            <option value="cover">Zone vullen en randen afsnijden</option>
          </select>
        </label>
      )}
    </>
  );
}

interface ChoiceProps {
  playlists: Playlist[];
  value: string;
  onChange: (playlist: Playlist | null) => void;
}

function PlaylistChoice({ playlists, value, onChange }: ChoiceProps) {
  return (
    <label>
      Welke afspeellijst
      <select
        value={value}
        onChange={({ target }) => onChange(playlists.find(({ id }) => id === target.value) ?? null)}
      >
        <option value="">Kies een afspeellijst</option>
        {byName(playlists, ({ name }) => name).map(({ id, name, published }) => (
          <option key={id} value={id}>
            {name}
            {!published && ' (nog niet gepubliceerd)'}
          </option>
        ))}
      </select>
    </label>
  );
}

interface AppChoiceProps {
  apps: App[];
  value: string;
  onChange: (app: App | null) => void;
}

function AppChoice({ apps, value, onChange }: AppChoiceProps) {
  const { tenant } = useTenant();
  const base = `/klanten/${tenant.id}/apps`;
  return (
    <>
      <label>
        Welke app
        <select
          value={value}
          onChange={({ target }) => onChange(apps.find(({ id }) => id === target.value) ?? null)}
        >
          <option value="">Kies een app</option>
          {byName(apps, ({ name }) => name).map(({ id, name, app }) => (
            <option key={id} value={id}>
              {name} ({APP_LABELS[app.type].toLowerCase()})
            </option>
          ))}
        </select>
      </label>
      <Link href={value ? `${base}/${value}` : `${base}/nieuw`} target="_blank">
        {value ? 'Deze app aanpassen (nieuw tabblad)' : 'Een app maken (nieuw tabblad)'}
      </Link>
    </>
  );
}
