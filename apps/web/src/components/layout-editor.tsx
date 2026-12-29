'use client';

import {
  type App,
  appSchema,
  CANVAS,
  type LayoutDetail,
  MAX_ZONES,
  MIN_ZONE_SIZE,
  type Orientation,
  orientationSchema,
  pageSchema,
  type Playlist,
  playlistSchema,
  type SaveZoneContent,
  type Zone,
  type ZoneContent,
} from '@dsignos/contracts';
import Link from 'next/link';
import { type KeyboardEvent, type PointerEvent, useCallback, useRef, useState } from 'react';
import { callApi, fetchAll } from '../lib/api';
import { APP_LABELS, byName, ORIENTATION_LABELS } from '../lib/labels';
import { LayoutPreview, placeOf, ZoneView } from './layout-canvas';
import { MediaPicker } from './media-picker';
import { PublishBar } from './publish-bar';
import { Loaded, useResource } from './resource';
import { useTenant } from './tenant';

/** Dragging and the arrow keys move in steps, so that edges line up. */
const STEP = 10;
const playlistPages = pageSchema(playlistSchema);
const appPages = pageSchema(appSchema);

type Place = Pick<Zone, 'x' | 'y' | 'width' | 'height'>;

const between = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

/** The nearest place that lies completely on the canvas. */
function fitOnCanvas({ x, y, width, height }: Place, orientation: Orientation): Place {
  const canvas = CANVAS[orientation];
  const size = {
    width: between(Math.round(width) || 0, MIN_ZONE_SIZE, canvas.width),
    height: between(Math.round(height) || 0, MIN_ZONE_SIZE, canvas.height),
  };
  return {
    ...size,
    x: between(Math.round(x) || 0, 0, canvas.width - size.width),
    y: between(Math.round(y) || 0, 0, canvas.height - size.height),
  };
}

function toSave(content: ZoneContent | null): SaveZoneContent | null {
  if (content?.type === 'media') return { type: 'media', id: content.media.id };
  if (content?.type === 'playlist') return { type: 'playlist', id: content.id };
  if (content?.type === 'app') return { type: 'app', id: content.app.id };
  return null;
}

/** Changes when the draft does. A new name or a renewed address of a picture makes no difference. */
export function draftKey({ zones, background, published, hasChanges }: LayoutDetail): string {
  const saved = zones.map((zone) => ({ ...zone, content: toSave(zone.content) }));
  return JSON.stringify([saved, background, published, hasChanges]);
}

interface Props {
  layout: LayoutDetail;
  path: string;
  onChange: () => void;
}

export function LayoutEditor({ layout, path, onChange }: Props) {
  const { tenant } = useTenant();
  const { orientation } = layout;
  const [zones, setZones] = useState(layout.zones);
  const [background, setBackground] = useState(layout.background);
  const [selected, setSelected] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [screen, setScreen] = useState<Orientation>(orientation);
  const zone = zones[selected];

  const change = (next: Zone[]) => {
    setZones(next);
    setDirty(true);
  };
  const changeZone = (index: number, changes: Partial<Zone>) =>
    change(
      zones.map((it, position) => {
        if (position !== index) return it;
        const next = { ...it, ...changes };
        return { ...next, ...fitOnCanvas(next, orientation) };
      }),
    );
  const reorder = (to: number) => {
    const next = [...zones];
    next.splice(to, 0, ...next.splice(selected, 1));
    change(next);
    setSelected(to);
  };
  const add = () => {
    const { width, height } = CANVAS[orientation];
    // The first zone fills the screen. Later ones are smaller, so that both stay visible.
    const part = zones.length === 0 ? 1 : 0.4;
    const size = { width: width * part, height: height * part };
    const name = `Zone ${zones.length + 1}`;
    change([...zones, { name, x: 0, y: 0, ...size, fit: 'contain', content: null }]);
    setSelected(zones.length);
  };

  return (
    <>
      <PublishBar
        publication={layout}
        dirty={dirty}
        errors={{
          400: 'Controleer de zones. Misschien is media, een app of een afspeellijst intussen verwijderd.',
          LAYOUT_IN_LAYOUT:
            'Een van deze afspeellijsten bevat zelf een schermindeling, en kan dus niet in een zone staan.',
          409: 'Elke zone moet inhoud hebben, en een afspeellijst in een zone moet zelf al gepubliceerd zijn. Je concept is wel opgeslagen.',
        }}
        onSave={async () => {
          const body = {
            background,
            zones: zones.map(({ content, ...rest }) => ({ ...rest, content: toSave(content) })),
          };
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
            {...{ zones, background, orientation, selected }}
            onSelect={setSelected}
            onPlace={changeZone}
          />
          <div className="actions">
            <button type="button" disabled={zones.length >= MAX_ZONES} onClick={add}>
              Zone toevoegen
            </button>
            <label className="inline">
              Achtergrond
              <input
                type="color"
                value={background}
                onChange={({ target }) => {
                  setBackground(target.value);
                  setDirty(true);
                }}
              />
            </label>
          </div>
        </div>
        {zone ? (
          <fieldset key={`${selected} ${zones.length}`}>
            <legend>Gekozen zone</legend>
            <ZoneFields
              zone={zone}
              index={selected}
              count={zones.length}
              onChange={(changes) => changeZone(selected, changes)}
              onReorder={reorder}
              onRemove={() => {
                change(zones.filter((_, index) => index !== selected));
                setSelected(Math.max(0, selected - 1));
              }}
            />
          </fieldset>
        ) : (
          <p>Voeg een zone toe om te beginnen.</p>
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
        <LayoutPreview {...{ zones, background, orientation, screen }} />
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
  orientation: Orientation;
  selected: number;
  onSelect: (index: number) => void;
  onPlace: (index: number, place: Partial<Place>) => void;
}

function EditableCanvas(props: CanvasProps) {
  const { zones, background, orientation, selected, onSelect, onPlace } = props;
  const canvas = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; place: Place; resize: boolean }>(null);

  const begin = (event: PointerEvent<HTMLElement>, index: number, resize: boolean) => {
    const place = zones[index];
    if (!place || event.button !== 0) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    onSelect(index);
    drag.current = { x: event.clientX, y: event.clientY, place, resize };
  };
  const continueDrag = (event: PointerEvent<HTMLElement>, index: number) => {
    if (!drag.current || !canvas.current) return;
    event.stopPropagation();
    const { x, y, place, resize } = drag.current;
    const scale = CANVAS[orientation].width / canvas.current.clientWidth;
    const snap = (value: number) => Math.round(value / STEP) * STEP;
    const [right, down] = [(event.clientX - x) * scale, (event.clientY - y) * scale];
    if (resize) {
      const { width, height } = CANVAS[orientation];
      onPlace(index, {
        width: Math.min(snap(place.width + right), width - place.x),
        height: Math.min(snap(place.height + down), height - place.y),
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
    const [right = 0, down = 0] = step;
    onPlace(index, { x: place.x + right * STEP, y: place.y + down * STEP });
  };

  return (
    <div className={`screen ${orientation}`}>
      <div ref={canvas} className="canvas editable" style={{ background }}>
        {zones.map((zone, index) => (
          <div
            key={index}
            className="zone"
            role="button"
            tabIndex={0}
            aria-label={`Zone ${zone.name}`}
            aria-pressed={index === selected}
            style={placeOf(zone, orientation)}
            onFocus={() => onSelect(index)}
            onKeyDown={(event) => press(event, index)}
            onPointerDown={(event) => begin(event, index, false)}
            onPointerMove={(event) => continueDrag(event, index)}
            onPointerUp={end}
            onPointerCancel={end}
          >
            <ZoneView zone={zone} />
            {index === selected && (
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
  index: number;
  count: number;
  onChange: (changes: Partial<Zone>) => void;
  onReorder: (to: number) => void;
  onRemove: () => void;
}

function ZoneFields({ zone, index, count, onChange, onReorder, onRemove }: FieldsProps) {
  const { tenant } = useTenant();
  const { content } = zone;
  // The kind that was chosen, while the content itself still has to be chosen.
  const [kind, setKind] = useState(content?.type ?? '');
  const [choosing, setChoosing] = useState(content?.type !== 'media');
  const playlists = useResource(
    useCallback(() => fetchAll('/playlists', playlistPages, tenant.id), [tenant.id]),
  );
  const apps = useResource(useCallback(() => fetchAll('/apps', appPages, tenant.id), [tenant.id]));
  return (
    <>
      <label>
        Naam van de zone
        <input
          value={zone.name}
          maxLength={120}
          onChange={({ target }) => onChange({ name: target.value })}
        />
      </label>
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
              apps={all}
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
      {kind !== 'app' && (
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
      <div className="columns even">
        {PLACE_LABELS.map(([side, label]) => (
          <label key={side}>
            {label}
            <PixelInput value={zone[side]} onChange={(value) => onChange({ [side]: value })} />
          </label>
        ))}
      </div>
      <div className="actions">
        <button
          type="button"
          className="secondary"
          disabled={index === count - 1}
          onClick={() => onReorder(index + 1)}
        >
          Naar voren
        </button>
        <button
          type="button"
          className="secondary"
          disabled={index === 0}
          onClick={() => onReorder(index - 1)}
        >
          Naar achteren
        </button>
        <button type="button" className="danger" onClick={onRemove}>
          Zone verwijderen
        </button>
      </div>
    </>
  );
}

/** Takes over a number only when somebody has finished typing it, because it is then corrected. */
function PixelInput({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const [typed, setTyped] = useState<string>();
  const finish = () => {
    if (typed !== undefined && typed !== '') onChange(Number(typed));
    setTyped(undefined);
  };
  return (
    <input
      type="number"
      min={0}
      value={typed ?? value}
      onChange={({ target }) => setTyped(target.value)}
      onBlur={finish}
      onKeyDown={({ key }) => {
        if (key === 'Enter') finish();
      }}
    />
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
