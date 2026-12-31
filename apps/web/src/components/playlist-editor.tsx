'use client';

import {
  type App,
  DEFAULT_APP_MS,
  DEFAULT_IMAGE_MS,
  DEFAULT_LAYOUT_MS,
  MAX_PLAYLIST_ITEMS,
  MAX_TAG_ITEMS,
  type Media,
  type NamedContent,
  type PlaylistDetail,
  type PlaylistItem,
  type Transition,
  transitionSchema,
  type When,
} from '@dsignos/contracts';
import { useRef, useState } from 'react';
import { callApi } from '../lib/api';
import { hoursText, playingTime, TRANSITION_LABELS } from '../lib/labels';
import { AppView } from './app-view';
import { ALWAYS, HoursFields, hoursProblem } from './hours-fields';
import { MediaPicker } from './media-picker';
import { MediaThumbnail } from './media-thumbnail';
import { MusicChoice } from './music-choice';
import { AdPlacePicker, AppPicker, ContentPicker, TagPicker } from './playlist-pickers';
import { PublishBar } from './publish-bar';
import { NotInPlan } from './not-in-plan';
import { useTenant } from './tenant';

type Content =
  | { type: 'media'; media: Media }
  | { type: 'app'; app: App }
  /** A place where a booked advertisement comes. Without one, screens skip it. */
  | { type: 'ad'; id: string; name: string }
  | NamedContent
  /** `count` is null until the playlist was saved. */
  | { type: 'tag'; name: string; count: number | null };

interface Item {
  /** Tells apart the same media that occurs twice. */
  key: number;
  content: Content;
  durationMs: number | null;
  when: When | null;
  screenTags: string[];
}

/** Changes when the draft does. A new name of something in it makes no difference. */
export const draftKey = ({
  items,
  shuffle,
  transition,
  musicAppId,
  published,
  hasChanges,
}: PlaylistDetail): string =>
  JSON.stringify([
    items.map((it) => {
      const [content] = contentOf(it);
      return [content && toSave(content), it.durationMs, it.when, it.screenTags];
    }),
    ...[shuffle, transition, musicAppId, published, hasChanges],
  ]);

function contentOf({ media, app, placement, playlist, layout, tag }: PlaylistItem): Content[] {
  if (media) return [{ type: 'media', media }];
  if (app) return [{ type: 'app', app }];
  if (placement) return [{ type: 'ad', id: placement.id, name: placement.name }];
  if (playlist) return [{ type: 'playlist', ...playlist }];
  if (layout) return [{ type: 'layout', ...layout }];
  return tag ? [{ type: 'tag', ...tag }] : [];
}

function toSave(content: Content): object {
  switch (content.type) {
    case 'media':
      return { mediaId: content.media.id };
    case 'app':
      return { appId: content.app.id };
    case 'ad':
      return { placementId: content.id };
    case 'playlist':
      return { playlistId: content.id };
    case 'layout':
      return { layoutId: content.id };
    case 'tag':
      return { tag: content.name };
  }
}

/** Without a choice of somebody. Null for what has no length that can be chosen. */
function usualLength(content: Content): number | null {
  switch (content.type) {
    case 'media':
      return content.media.durationMs ?? DEFAULT_IMAGE_MS;
    case 'app':
      return DEFAULT_APP_MS;
    case 'layout':
      return DEFAULT_LAYOUT_MS;
    case 'tag':
      return DEFAULT_IMAGE_MS;
    default:
      return null;
  }
}

/** What an item adds to a round. What is in another playlist or tag can change, so it adds nothing. */
const lengthOf = ({ content, durationMs }: Item) =>
  content.type === 'tag' ? 0 : (durationMs ?? usualLength(content) ?? 0);

function nameOf({ content }: Item): string {
  if (content.type === 'media') return content.media.name;
  if (content.type === 'app') return content.app.name;
  return content.type === 'tag' ? `Tag ${content.name}` : content.name;
}

/** What comes on top of the length of a round. */
function extraText(items: Item[]): string {
  const has = (type: Content['type']) => items.some(({ content }) => content.type === type);
  const parts = [
    ...(has('ad') ? ['De reclame'] : []),
    ...(has('playlist') ? ['wat in de andere afspeellijsten staat'] : []),
    ...(has('tag') ? ['de media met een tag'] : []),
  ];
  if (parts.length === 0) return '';
  const text = parts.join(' en ');
  const verb = parts.length > 1 ? 'komen' : 'komt';
  return ` ${text[0]?.toUpperCase()}${text.slice(1)} ${verb} daar nog bij.`;
}

interface Props {
  playlist: PlaylistDetail;
  path: string;
  /** Every tag that some screen has. */
  screenTags: string[];
  onChange: () => void;
}

export function PlaylistEditor({ playlist, path, screenTags, onChange }: Props) {
  const { tenant, can, has } = useTenant();
  const manage = can('content:manage');
  const nextKey = useRef(playlist.items.length);
  const [items, setItems] = useState<Item[]>(() =>
    playlist.items.flatMap((item, key) => {
      const { durationMs, when, screenTags } = item;
      return contentOf(item).map((content) => ({ key, content, durationMs, when, screenTags }));
    }),
  );
  const [shuffle, setShuffle] = useState(playlist.shuffle);
  const [transition, setTransition] = useState(playlist.transition);
  const [musicAppId, setMusicAppId] = useState(playlist.musicAppId);
  const [dirty, setDirty] = useState(false);
  const [dragged, setDragged] = useState<number>();
  /** The key of the item of which the limits are open. */
  const [opened, setOpened] = useState<number>();
  const change = (next: Item[]) => {
    setItems(next);
    setDirty(true);
  };
  const changeItem = (item: Item, changes: Partial<Item>) =>
    change(items.map((it) => (it === item ? { ...item, ...changes } : it)));
  const add = (content: Content) =>
    change([
      ...items,
      { key: nextKey.current++, content, durationMs: null, when: null, screenTags: [] },
    ]);
  const move = (from: number, to: number) => {
    const next = [...items];
    next.splice(to, 0, ...next.splice(from, 1));
    change(next);
  };
  const own = items.filter(({ content }) => content.type !== 'ad');
  const tags = items.filter(({ content }) => content.type === 'tag');

  return (
    <>
      {manage && (
        <PublishBar
          publication={playlist}
          dirty={dirty}
          errors={{
            400: 'Een speeltijd of voorwaarde klopt niet, of iets in de lijst is intussen verwijderd.',
            409:
              own.length === 0
                ? 'Voeg eerst een eigen afbeelding, video of app toe. Alleen reclame is niet genoeg.'
                : 'Publiceer eerst de afspeellijsten en schermindelingen in deze lijst. Je wijzigingen zijn wel opgeslagen.',
            APPS_NOT_PUBLISHED:
              'Publiceer eerst de apps in deze lijst, ook de muziek. Je wijzigingen zijn wel opgeslagen.',
            PLAYLIST_LOOP:
              'Een van deze afspeellijsten bevat deze lijst zelf, in wat opgeslagen is of op de schermen. Zo zou ze nooit eindigen.',
            LAYOUT_IN_LAYOUT:
              'Deze afspeellijst staat in een zone van een schermindeling. Dan kan er geen schermindeling in, ook niet via een andere lijst.',
          }}
          onSave={async () => {
            const body = {
              ...{ shuffle, transition, musicAppId },
              items: items.map(({ content, durationMs, when, screenTags }) => ({
                ...toSave(content),
                ...(usualLength(content) !== null && { durationMs }),
                ...(content.type !== 'ad' && { when, screenTags }),
              })),
            };
            await callApi(path, 'PATCH', body, tenant.id);
            setDirty(false);
          }}
          onPublish={async () => {
            await callApi(`${path}/publish`, 'POST', undefined, tenant.id);
          }}
          onDone={onChange}
        />
      )}
      {items.length === 0 ? (
        <p>Deze afspeellijst is nog leeg.</p>
      ) : (
        <p>
          Eén ronde duurt {playingTime(items.reduce((total, item) => total + lengthOf(item), 0))}.
          {extraText(items)} Daarna begint ze opnieuw.
        </p>
      )}
      {own.length > 0 && own.every(({ when, screenTags }) => when || screenTags.length > 0) && (
        <p>
          Alles in deze lijst heeft voorwaarden. Op een moment dat niets past, blijft het scherm
          zwart.
        </p>
      )}
      <ol className="items" aria-label="Items">
        {items.map((item, index) => (
          <li
            key={item.key}
            // Dragging would make it impossible to select text in the fields.
            draggable={manage && opened !== item.key}
            data-dragged={dragged === index || undefined}
            onDragStart={() => setDragged(index)}
            onDragEnd={() => setDragged(undefined)}
            onDragOver={(event) => {
              if (dragged === undefined) return;
              event.preventDefault();
              if (dragged === index) return;
              move(dragged, index);
              setDragged(index);
            }}
            onDrop={(event) => event.preventDefault()}
          >
            <Thumbnail content={item.content} />
            <span className="what">
              {nameOf(item)}
              <Notes item={item} />
            </span>
            {manage ? (
              <>
                <Seconds item={item} onChange={(durationMs) => changeItem(item, { durationMs })} />
                <span className="actions">
                  {item.content.type !== 'ad' && (
                    <button
                      type="button"
                      className="secondary"
                      aria-label={`Voorwaarden voor ${nameOf(item)}`}
                      aria-expanded={opened === item.key}
                      onClick={() => setOpened(opened === item.key ? undefined : item.key)}
                    >
                      Voorwaarden
                    </button>
                  )}
                  <button
                    type="button"
                    className="secondary"
                    aria-label={`${nameOf(item)} omhoog`}
                    disabled={index === 0}
                    onClick={() => move(index, index - 1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    aria-label={`${nameOf(item)} omlaag`}
                    disabled={index === items.length - 1}
                    onClick={() => move(index, index + 1)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="danger"
                    aria-label={`${nameOf(item)} uit de lijst halen`}
                    onClick={() => change(items.filter((it) => it !== item))}
                  >
                    ×
                  </button>
                </span>
                {opened === item.key && !has('smart_playlists') && (
                  <NotInPlan feature="smart_playlists" />
                )}
                {opened === item.key &&
                  (has('smart_playlists') || item.when || item.screenTags.length > 0) && (
                    <Limits
                      item={item}
                      screenTags={screenTags}
                      onChange={(changes) => changeItem(item, changes)}
                    />
                  )}
              </>
            ) : (
              lengthOf(item) > 0 && <span>{playingTime(lengthOf(item))}</span>
            )}
          </li>
        ))}
      </ol>
      <section>
        <h2>Afspelen</h2>
        {manage ? (
          <div className="narrow">
            <label className="check">
              <input
                type="checkbox"
                checked={shuffle}
                onChange={({ target }) => {
                  setShuffle(target.checked);
                  setDirty(true);
                }}
              />
              Elke ronde in een andere volgorde
            </label>
            {shuffle && items.length > own.length && (
              <small>Reclameplaatsen blijven op hun plaats.</small>
            )}
            <label>
              Overgang
              <select
                value={transition}
                onChange={({ target }) => {
                  setTransition(target.value as Transition);
                  setDirty(true);
                }}
              >
                {transitionSchema.options.map((option) => (
                  <option key={option} value={option}>
                    {TRANSITION_LABELS[option]}
                  </option>
                ))}
              </select>
            </label>
            <MusicChoice
              value={musicAppId}
              onChange={(appId) => {
                setMusicAppId(appId);
                setDirty(true);
              }}
            />
          </div>
        ) : (
          <p>
            {shuffle ? 'Elke ronde in een andere volgorde' : 'In deze volgorde'}, overgang:{' '}
            {TRANSITION_LABELS[transition]}.
          </p>
        )}
      </section>
      {manage && (
        <section>
          <h2>Media toevoegen</h2>
          {items.length >= MAX_PLAYLIST_ITEMS ? (
            <p>Een afspeellijst kan hoogstens {MAX_PLAYLIST_ITEMS} items hebben.</p>
          ) : (
            <>
              <MediaPicker onPick={(media) => add({ type: 'media', media })} />
              {has('smart_playlists') && (
                <TagPicker
                  full={tags.length >= MAX_TAG_ITEMS}
                  onPick={(name) => add({ type: 'tag', name, count: null })}
                />
              )}
              <ContentPicker
                playlistId={playlist.id}
                onPick={({ type, id, name }) => add({ type, id, name })}
              />
              <AppPicker onPick={(app) => add({ type: 'app', app })} />
              {can('ads:read') && has('ads') && (
                <AdPlacePicker onPick={(placement) => add({ type: 'ad', ...placement })} />
              )}
            </>
          )}
        </section>
      )}
    </>
  );
}

function Thumbnail({ content }: { content: Content }) {
  switch (content.type) {
    case 'media':
      return <MediaThumbnail media={content.media} />;
    case 'app':
      return (
        <span className="thumbnail app-thumbnail">
          <AppView app={content.app.app} feed={content.app.feed} empty="App" />
        </span>
      );
    case 'ad':
      return <span className="thumbnail ad">Reclame</span>;
    case 'playlist':
      return <span className="thumbnail ad">Lijst</span>;
    case 'layout':
      return <span className="thumbnail ad">Indeling</span>;
    case 'tag':
      return <span className="thumbnail ad">Tag</span>;
  }
}

/** When and where it plays, also when that was chosen for the file itself. */
function Notes({ item: { content, when, screenTags } }: { item: Item }) {
  const own = content.type === 'media' ? content.media.when : null;
  return (
    <>
      {content.type === 'tag' && content.count !== null && (
        <small>
          {content.count === 1 ? 'nu 1 bestand' : `nu ${content.count} bestanden`}, nieuwe komen er
          vanzelf bij
        </small>
      )}
      {when && <small>{hoursText(when)}</small>}
      {own && <small>het bestand zelf: {hoursText(own)}</small>}
      {screenTags.length > 0 && <small>alleen op schermen met tag {screenTags.join(' of ')}</small>}
    </>
  );
}

interface LimitsProps {
  item: Item;
  screenTags: string[];
  onChange: (changes: Pick<Partial<Item>, 'when' | 'screenTags'>) => void;
}

function Limits({ item: { when, screenTags: chosen }, screenTags, onChange }: LimitsProps) {
  const { tenant } = useTenant();
  // A tag that no screen has any more must stay visible, or nobody could take it away.
  const all = [...new Set([...screenTags, ...chosen])].sort((a, b) => a.localeCompare(b, 'nl'));
  const problem = when && hoursProblem(when);
  return (
    <div className="edit">
      <fieldset>
        <legend>Wanneer</legend>
        <label className="check">
          <input
            type="checkbox"
            checked={when !== null}
            onChange={({ target }) => onChange({ when: target.checked ? ALWAYS : null })}
          />
          Alleen op bepaalde dagen en uren
        </label>
        {when && (
          <HoursFields value={when} onChange={(next) => onChange({ when: { ...when, ...next } })} />
        )}
        {problem && <p role="alert">{problem}</p>}
      </fieldset>
      <fieldset>
        <legend>Waar</legend>
        {all.length === 0 ? (
          <p>
            Dit speelt op alle schermen. Geef schermen een tag op hun pagina bij{' '}
            <a href={`/klanten/${tenant.id}/players`}>Players</a> om hier te kunnen kiezen.
          </p>
        ) : (
          <div className="checks" role="group" aria-label="Alleen op schermen met tag">
            <strong>Alleen op schermen met een van deze tags</strong>
            {all.map((tag) => (
              <label key={tag} className="check">
                <input
                  type="checkbox"
                  checked={chosen.includes(tag)}
                  onChange={({ target }) =>
                    onChange({
                      screenTags: target.checked
                        ? [...chosen, tag].sort()
                        : chosen.filter((it) => it !== tag),
                    })
                  }
                />
                {tag}
              </label>
            ))}
          </div>
        )}
        {all.length > 0 && chosen.length === 0 && <small>Niets gekozen: op alle schermen.</small>}
      </fieldset>
    </div>
  );
}

function Seconds({ item, onChange }: { item: Item; onChange: (ms: number | null) => void }) {
  const { content, durationMs } = item;
  const usual = usualLength(content);
  if (usual === null) return null;
  // Only a video has an end.
  const longest = content.type === 'media' ? content.media.durationMs : null;
  return (
    <label className="seconds">
      {content.type === 'tag' ? 'Seconden per afbeelding' : 'Seconden'}
      <input
        type="number"
        min={1}
        max={longest === null ? 3600 : Math.floor(longest / 1000)}
        aria-label={`Seconden voor ${nameOf(item)}`}
        placeholder={`${Math.round(usual / 1000)}`}
        value={durationMs === null ? '' : durationMs / 1000}
        onChange={({ target }) =>
          onChange(target.value === '' ? null : Math.round(target.valueAsNumber * 1000))
        }
      />
    </label>
  );
}
