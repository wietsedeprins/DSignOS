'use client';

import {
  adPlacementSchema,
  type App,
  appSchema,
  DEFAULT_APP_MS,
  DEFAULT_IMAGE_MS,
  MAX_PLAYLIST_ITEMS,
  type Media,
  pageSchema,
  type PlaylistDetail,
  playlistDetailSchema,
} from '@dsignos/contracts';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useRef, useState } from 'react';
import { AppView } from '../../../../../components/app-view';
import { ApiForm, field } from '../../../../../components/api-form';
import { ConfirmButton } from '../../../../../components/confirm-button';
import { MediaPicker } from '../../../../../components/media-picker';
import { MediaThumbnail } from '../../../../../components/media-thumbnail';
import { PublishBar } from '../../../../../components/publish-bar';
import { Loaded, useResource } from '../../../../../components/resource';
import { useTenant } from '../../../../../components/tenant';
import { UsedIn } from '../../../../../components/used-in';
import { callApi, fetchAll } from '../../../../../lib/api';
import { byName, playingTime } from '../../../../../lib/labels';

const placementPages = pageSchema(adPlacementSchema);
const appPages = pageSchema(appSchema);

export default function PlaylistPage() {
  const { playlistId } = useParams<{ playlistId: string }>();
  return <PlaylistScreen key={playlistId} playlistId={playlistId} />;
}

function PlaylistScreen({ playlistId }: { playlistId: string }) {
  const { tenant, can } = useTenant();
  const router = useRouter();
  const path = `/playlists/${encodeURIComponent(playlistId)}`;
  const list = `/klanten/${tenant.id}/afspeellijsten`;
  const resource = useResource(
    useCallback(
      async () => playlistDetailSchema.parse(await callApi(path, 'GET', undefined, tenant.id)),
      [path, tenant.id],
    ),
  );
  return (
    <>
      <p>
        <Link href={list}>Terug naar afspeellijsten</Link>
      </p>
      {/* 400: the address of this page does not hold a valid id. */}
      <Loaded resource={resource} errors={{ 400: 'Deze afspeellijst bestaat niet.' }}>
        {(playlist) => (
          <>
            <h1>{playlist.name}</h1>
            <Items
              // After saving, start again from what the API holds. Only a new name changes nothing.
              key={draftKey(playlist)}
              playlist={playlist}
              path={path}
              onChange={resource.reload}
            />
            <div className="narrow">
              <UsedIn usage={playlist.usedIn} />
              {can('content:manage') && (
                <>
                  <h2>Gegevens</h2>
                  <ApiForm
                    submitLabel="Naam opslaan"
                    onSubmit={async (data) => {
                      await callApi(path, 'PATCH', { name: field(data, 'name') }, tenant.id);
                      resource.reload();
                    }}
                  >
                    <label>
                      Naam
                      <input name="name" defaultValue={playlist.name} maxLength={120} required />
                    </label>
                  </ApiForm>
                  <hr />
                  <ConfirmButton
                    label="Afspeellijst verwijderen"
                    question={`${playlist.name} definitief verwijderen? De media blijft bestaan.`}
                    confirmLabel="Ja, verwijderen"
                    errors={{
                      409: 'Deze afspeellijst wordt nog gebruikt. Haal ze eerst daar weg.',
                    }}
                    onConfirm={async () => {
                      await callApi(path, 'DELETE', undefined, tenant.id);
                      router.push(list);
                    }}
                  />
                </>
              )}
            </div>
          </>
        )}
      </Loaded>
    </>
  );
}

/** Changes when the draft does. */
const draftKey = ({ items, published, hasChanges }: PlaylistDetail) =>
  JSON.stringify([
    items.map((it) => [(it.media ?? it.app ?? it.placement)?.id, it.durationMs]),
    published,
    hasChanges,
  ]);

interface MediaItem {
  /** Tells apart the same media that occurs twice. */
  key: number;
  media: Media;
  durationMs: number | null;
}

interface AppItem {
  key: number;
  app: App;
  durationMs: number | null;
}

/** A place where a booked advertisement comes. Without one, screens skip it. */
interface AdItem {
  key: number;
  placement: { id: string; name: string };
}

type Item = MediaItem | AppItem | AdItem;

interface ItemsProps {
  playlist: PlaylistDetail;
  path: string;
  onChange: () => void;
}

/** Without a choice of somebody. */
const usualLength = (item: MediaItem | AppItem) =>
  'app' in item ? DEFAULT_APP_MS : (item.media.durationMs ?? DEFAULT_IMAGE_MS);
const lengthOf = (item: Item) => ('placement' in item ? 0 : (item.durationMs ?? usualLength(item)));
const nameOf = (item: Item) => {
  if ('media' in item) return item.media.name;
  return 'app' in item ? item.app.name : item.placement.name;
};

function toSave(item: Item): object {
  if ('media' in item) return { mediaId: item.media.id, durationMs: item.durationMs };
  if ('app' in item) return { appId: item.app.id, durationMs: item.durationMs };
  return { placementId: item.placement.id };
}

function Items({ playlist, path, onChange }: ItemsProps) {
  const { tenant, can } = useTenant();
  const manage = can('content:manage');
  const nextKey = useRef(playlist.items.length);
  const [items, setItems] = useState<Item[]>(() =>
    playlist.items.flatMap(({ media, app, placement, durationMs }, key): Item[] => {
      if (media) return [{ key, media, durationMs }];
      if (app) return [{ key, app, durationMs }];
      return placement ? [{ key, placement }] : [];
    }),
  );
  const [dirty, setDirty] = useState(false);
  const [dragged, setDragged] = useState<number>();
  const change = (next: Item[]) => {
    setItems(next);
    setDirty(true);
  };
  const move = (from: number, to: number) => {
    const next = [...items];
    next.splice(to, 0, ...next.splice(from, 1));
    change(next);
  };

  return (
    <>
      {manage && (
        <PublishBar
          publication={playlist}
          dirty={dirty}
          errors={{
            400: 'Een speeltijd klopt niet, of iets in de lijst is intussen verwijderd.',
            409: 'Voeg eerst een eigen afbeelding, video of app toe. Alleen reclame is niet genoeg.',
          }}
          onSave={async () => {
            await callApi(path, 'PATCH', { items: items.map(toSave) }, tenant.id);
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
          {items.some((item) => 'placement' in item) && ' De reclame komt daar nog bij.'} Daarna
          begint ze opnieuw.
        </p>
      )}
      <ol className="items" aria-label="Items">
        {items.map((item, index) => (
          <li
            key={item.key}
            draggable={manage}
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
            <Thumbnail item={item} />
            <span className="file">{nameOf(item)}</span>
            {manage ? (
              <>
                {!('placement' in item) && (
                  <Seconds
                    item={item}
                    onChange={(durationMs) =>
                      change(items.map((it) => (it === item ? { ...item, durationMs } : it)))
                    }
                  />
                )}
                <span className="actions">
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
              </>
            ) : (
              !('placement' in item) && <span>{playingTime(lengthOf(item))}</span>
            )}
          </li>
        ))}
      </ol>
      {manage && (
        <section>
          <h2>Media toevoegen</h2>
          {items.length >= MAX_PLAYLIST_ITEMS ? (
            <p>Een afspeellijst kan hoogstens {MAX_PLAYLIST_ITEMS} items hebben.</p>
          ) : (
            <>
              <MediaPicker
                onPick={(media) =>
                  change([...items, { key: nextKey.current++, media, durationMs: null }])
                }
              />
              <AppPicker
                onPick={(app) =>
                  change([...items, { key: nextKey.current++, app, durationMs: null }])
                }
              />
              {can('ads:read') && (
                <AdPlacePicker
                  onPick={(placement) => change([...items, { key: nextKey.current++, placement }])}
                />
              )}
            </>
          )}
        </section>
      )}
    </>
  );
}

function Thumbnail({ item }: { item: Item }) {
  if ('media' in item) return <MediaThumbnail media={item.media} />;
  if ('placement' in item) return <span className="thumbnail ad">Reclame</span>;
  return (
    <span className="thumbnail app-thumbnail">
      <AppView app={item.app.app} feed={item.app.feed} empty="App" />
    </span>
  );
}

function AppPicker({ onPick }: { onPick: (app: App) => void }) {
  const { tenant } = useTenant();
  const apps = useResource(useCallback(() => fetchAll('/apps', appPages, tenant.id), [tenant.id]));
  return (
    <>
      <h2>App toevoegen</h2>
      <p>
        Een klok, het weer, je agenda en meer.{' '}
        <Link href={`/klanten/${tenant.id}/apps`}>Beheer de apps</Link>
      </p>
      <Loaded resource={apps}>
        {(all) =>
          all.length === 0 ? (
            <p>Er zijn nog geen apps.</p>
          ) : (
            <div className="actions">
              {byName(all, ({ name }) => name).map((app) => (
                <button
                  key={app.id}
                  type="button"
                  className="secondary"
                  onClick={() => onPick(app)}
                >
                  {app.name} toevoegen
                </button>
              ))}
            </div>
          )
        }
      </Loaded>
    </>
  );
}

function AdPlacePicker({ onPick }: { onPick: (placement: AdItem['placement']) => void }) {
  const { tenant } = useTenant();
  const placements = useResource(
    useCallback(() => fetchAll('/ad-placements', placementPages, tenant.id), [tenant.id]),
  );
  return (
    <>
      <h2>Reclameplaats toevoegen</h2>
      <p>
        Hier komt de reclame die je hebt geboekt. Is er niets geboekt, dan slaan schermen deze
        plaats over. <Link href={`/klanten/${tenant.id}/reclame/plaatsen`}>Beheer de plaatsen</Link>
      </p>
      <Loaded resource={placements}>
        {(all) =>
          all.length === 0 ? (
            <p>Er zijn nog geen reclameplaatsen.</p>
          ) : (
            <div className="actions">
              {byName(all, ({ name }) => name).map(({ id, name }) => (
                <button
                  key={id}
                  type="button"
                  className="secondary"
                  onClick={() => onPick({ id, name })}
                >
                  {name} toevoegen
                </button>
              ))}
            </div>
          )
        }
      </Loaded>
    </>
  );
}

function Seconds({
  item,
  onChange,
}: {
  item: MediaItem | AppItem;
  onChange: (ms: number | null) => void;
}) {
  const usual = usualLength(item);
  // Only a video has an end.
  const longest = 'media' in item ? item.media.durationMs : null;
  return (
    <label className="seconds">
      Seconden
      <input
        type="number"
        min={1}
        max={longest === null ? 3600 : Math.floor(longest / 1000)}
        aria-label={`Seconden voor ${nameOf(item)}`}
        placeholder={`${Math.round(usual / 1000)}`}
        value={item.durationMs === null ? '' : item.durationMs / 1000}
        onChange={({ target }) =>
          onChange(target.value === '' ? null : Math.round(target.valueAsNumber * 1000))
        }
      />
    </label>
  );
}
