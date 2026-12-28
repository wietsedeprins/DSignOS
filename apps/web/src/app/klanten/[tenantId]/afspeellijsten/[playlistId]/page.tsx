'use client';

import {
  DEFAULT_IMAGE_MS,
  MAX_PLAYLIST_ITEMS,
  type Media,
  type PlaylistDetail,
  playlistDetailSchema,
} from '@dsignos/contracts';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useRef, useState } from 'react';
import { ApiForm, field } from '../../../../../components/api-form';
import { ConfirmButton } from '../../../../../components/confirm-button';
import { MediaPicker } from '../../../../../components/media-picker';
import { MediaThumbnail } from '../../../../../components/media-thumbnail';
import { PublishBar } from '../../../../../components/publish-bar';
import { Loaded, useResource } from '../../../../../components/resource';
import { useTenant } from '../../../../../components/tenant';
import { UsedIn } from '../../../../../components/used-in';
import { callApi } from '../../../../../lib/api';
import { playingTime } from '../../../../../lib/labels';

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
  JSON.stringify([items.map((it) => [it.media.id, it.durationMs]), published, hasChanges]);

interface Item {
  /** Tells apart the same media that occurs twice. */
  key: number;
  media: Media;
  durationMs: number | null;
}

interface ItemsProps {
  playlist: PlaylistDetail;
  path: string;
  onChange: () => void;
}

const lengthOf = ({ media, durationMs }: Item) =>
  durationMs ?? media.durationMs ?? DEFAULT_IMAGE_MS;

function Items({ playlist, path, onChange }: ItemsProps) {
  const { tenant, can } = useTenant();
  const manage = can('content:manage');
  const nextKey = useRef(playlist.items.length);
  const [items, setItems] = useState<Item[]>(() =>
    playlist.items.map(({ media, durationMs }, key) => ({ key, media, durationMs })),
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
            400: 'Een speeltijd klopt niet, of een bestand is intussen verwijderd.',
            409: 'Voeg eerst iets toe: een lege afspeellijst kan niet gepubliceerd worden.',
          }}
          onSave={async () => {
            const body = {
              items: items.map(({ media, durationMs }) => ({ mediaId: media.id, durationMs })),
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
          Daarna begint ze opnieuw.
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
            <MediaThumbnail media={item.media} />
            <span className="file">{item.media.name}</span>
            {manage ? (
              <>
                <Seconds
                  item={item}
                  onChange={(durationMs) =>
                    change(items.map((it) => (it === item ? { ...it, durationMs } : it)))
                  }
                />
                <span className="actions">
                  <button
                    type="button"
                    className="secondary"
                    aria-label={`${item.media.name} omhoog`}
                    disabled={index === 0}
                    onClick={() => move(index, index - 1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    aria-label={`${item.media.name} omlaag`}
                    disabled={index === items.length - 1}
                    onClick={() => move(index, index + 1)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="danger"
                    aria-label={`${item.media.name} uit de lijst halen`}
                    onClick={() => change(items.filter((it) => it !== item))}
                  >
                    ×
                  </button>
                </span>
              </>
            ) : (
              <span>{playingTime(lengthOf(item))}</span>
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
            <MediaPicker
              onPick={(media) =>
                change([...items, { key: nextKey.current++, media, durationMs: null }])
              }
            />
          )}
        </section>
      )}
    </>
  );
}

function Seconds({ item, onChange }: { item: Item; onChange: (ms: number | null) => void }) {
  const usual = item.media.durationMs ?? DEFAULT_IMAGE_MS;
  return (
    <label className="seconds">
      Seconden
      <input
        type="number"
        min={1}
        max={item.media.durationMs === null ? 3600 : Math.floor(item.media.durationMs / 1000)}
        aria-label={`Seconden voor ${item.media.name}`}
        placeholder={`${Math.round(usual / 1000)}`}
        value={item.durationMs === null ? '' : item.durationMs / 1000}
        onChange={({ target }) =>
          onChange(target.value === '' ? null : Math.round(target.valueAsNumber * 1000))
        }
      />
    </label>
  );
}
