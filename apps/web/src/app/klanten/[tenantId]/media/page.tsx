'use client';

import {
  MAX_PLAYLIST_ITEMS,
  type Media,
  type MediaFolder,
  mediaFoldersSchema,
  mediaSchema,
  mediaTagsSchema,
  pageSchema,
  playlistSchema,
} from '@dsignos/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { ConfirmButton } from '../../../../components/confirm-button';
import { MediaFolders } from '../../../../components/media-folders';
import { MediaSelection } from '../../../../components/media-selection';
import { MediaThumbnail } from '../../../../components/media-thumbnail';
import { MediaUploader } from '../../../../components/media-uploader';
import { PhotoSearch } from '../../../../components/photo-search';
import { Loaded, useResource } from '../../../../components/resource';
import { useTenant } from '../../../../components/tenant';
import { callApi } from '../../../../lib/api';
import { byName, hoursText, MEDIA_STATUS_LABELS } from '../../../../lib/labels';

const mediaPage = pageSchema(mediaSchema);
const PAGE_SIZE = 60;
const CHECKING_POLL_MS = 2_000;
const TYPING_PAUSE_MS = 300;

const KIND_LABELS = { image: 'Afbeeldingen', video: 'Video’s', audio: 'Muziek' };

interface Filter {
  search: string;
  kind: string;
  tag: string;
  archived: boolean;
  /** Null for the top. */
  folder: string | null;
}

const NO_FILTER: Filter = { search: '', kind: '', tag: '', archived: false, folder: null };

/** At the top, a filter looks in all folders. Without one, only what is in no folder is listed. */
const isFiltered = ({ search, kind, tag, archived }: Filter) =>
  search.trim() !== '' || kind !== '' || tag !== '' || archived;

async function loadMedia(tenantId: string, filter: Filter, pages: number) {
  const items: Media[] = [];
  let cursor: string | null = null;
  const folder = filter.folder ?? (isFiltered(filter) ? null : 'none');
  for (let page = 0; page < pages && (page === 0 || cursor); page++) {
    const query = new URLSearchParams({ limit: `${PAGE_SIZE}`, archived: `${filter.archived}` });
    for (const name of ['search', 'kind', 'tag'] as const) {
      if (filter[name].trim()) query.set(name, filter[name]);
    }
    if (folder) query.set('folder', folder);
    if (cursor) query.set('cursor', cursor);
    const answer = mediaPage.parse(await callApi(`/media?${query}`, 'GET', undefined, tenantId));
    items.push(...answer.items);
    cursor = answer.nextCursor;
  }
  return { items, hasMore: cursor !== null };
}

const isChecking = ({ status }: Media) => status === 'processing';

export default function MediaPage() {
  const { tenant, can, support } = useTenant();
  const [filter, setFilter] = useState(NO_FILTER);
  const [typed, setTyped] = useState('');
  const [pages, setPages] = useState(1);
  const [searchesPhotos, setSearchesPhotos] = useState(false);
  /** The chosen files, or null while not choosing. */
  const [selection, setSelection] = useState<ReadonlySet<string> | null>(null);
  const change = (changes: Partial<Filter>) => {
    setFilter((current) => ({ ...current, ...changes }));
    setPages(1);
    setSelection((current) => current && new Set());
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      setFilter((current) => (current.search === typed ? current : { ...current, search: typed }));
    }, TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  const media = useResource(
    useCallback(async () => {
      const [list, tags, folders] = await Promise.all([
        loadMedia(tenant.id, filter, pages),
        callApi('/media/tags', 'GET', undefined, tenant.id),
        callApi('/media-folders', 'GET', undefined, tenant.id),
      ]);
      return {
        ...list,
        tags: mediaTagsSchema.parse(tags),
        folders: mediaFoldersSchema.parse(folders),
      };
    }, [tenant.id, filter, pages]),
    {
      // In support mode every request ends up in the audit log of the customer, so do not repeat it.
      pollMs: ({ items }) => (!support && items.some(isChecking) ? CHECKING_POLL_MS : undefined),
    },
  );
  const filtered = isFiltered(filter);
  const manages = can('media:manage');

  return (
    <>
      <div className="heading">
        <h1>Media</h1>
        <div className="actions">
          {support && (
            <button type="button" className="secondary" onClick={media.reload}>
              Verversen
            </button>
          )}
          {manages && (
            <>
              <button
                type="button"
                className="secondary"
                aria-expanded={searchesPhotos}
                onClick={() => setSearchesPhotos(!searchesPhotos)}
              >
                Gratis foto’s zoeken
              </button>
              <button
                type="button"
                className="secondary"
                aria-pressed={selection !== null}
                onClick={() => setSelection(selection ? null : new Set())}
              >
                {selection ? 'Klaar met kiezen' : 'Meerdere kiezen'}
              </button>
            </>
          )}
        </div>
      </div>
      {manages && <MediaUploader folderId={filter.folder} onUploaded={media.reload} />}
      {manages && searchesPhotos && <PhotoSearch folderId={filter.folder} onAdded={media.reload} />}
      <Loaded resource={media}>
        {({ items, hasMore, tags, folders }) => (
          <>
            <div className="filters" role="search">
              <label>
                Zoeken op naam
                <input
                  type="search"
                  value={typed}
                  maxLength={120}
                  onChange={(event) => setTyped(event.target.value)}
                />
              </label>
              <label>
                Soort
                <select
                  value={filter.kind}
                  onChange={({ target }) => change({ kind: target.value })}
                >
                  <option value="">Alles</option>
                  {Object.entries(KIND_LABELS).map(([kind, label]) => (
                    <option key={kind} value={kind}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Tag
                <select value={filter.tag} onChange={({ target }) => change({ tag: target.value })}>
                  <option value="">Alle tags</option>
                  {tags.map((tag) => (
                    <option key={tag}>{tag}</option>
                  ))}
                </select>
              </label>
              <label>
                Toon
                <select
                  value={`${filter.archived}`}
                  onChange={({ target }) => change({ archived: target.value === 'true' })}
                >
                  <option value="false">In gebruik</option>
                  <option value="true">Archief</option>
                </select>
              </label>
            </div>
            <MediaFolders
              folders={folders}
              current={filter.folder}
              onOpen={(folder) => change({ folder })}
              onChange={media.reload}
            />
            {selection && (
              <MediaSelection
                selected={items.filter(({ id }) => selection.has(id))}
                folders={folders}
                onDone={() => {
                  setSelection(new Set());
                  media.reload();
                }}
              />
            )}
            {!filtered && filter.folder && items.length > 0 && can('content:manage') && (
              <PlaylistOfFolder folder={folders.find(({ id }) => id === filter.folder)} />
            )}
            {items.length === 0 && (
              <p>
                {filter.archived && filter.search === '' && filter.kind === '' && filter.tag === ''
                  ? 'Het archief is leeg.'
                  : filtered
                    ? 'Er is niets gevonden.'
                    : filter.folder
                      ? 'In deze map staan nog geen bestanden.'
                      : folders.length > 0
                        ? 'Alle media staat in mappen.'
                        : 'Er is nog geen media.'}
              </p>
            )}
            <ul className="media" aria-label="Media">
              {items.map((item) => (
                <li key={item.id}>
                  {selection ? (
                    <label className="pick">
                      <MediaThumbnail media={item} />
                      <span className="check">
                        <input
                          type="checkbox"
                          checked={selection.has(item.id)}
                          onChange={({ target }) => {
                            const next = new Set(selection);
                            if (target.checked) next.add(item.id);
                            else next.delete(item.id);
                            setSelection(next);
                          }}
                        />
                        <span className="file">{item.name}</span>
                      </span>
                    </label>
                  ) : (
                    <Link href={`/klanten/${tenant.id}/media/${item.id}`}>
                      <MediaThumbnail media={item} />
                      <span className="file">{item.name}</span>
                    </Link>
                  )}
                  {item.status !== 'ready' && (
                    <small className={isChecking(item) ? undefined : 'problem'}>
                      {MEDIA_STATUS_LABELS[item.status]}
                    </small>
                  )}
                  {item.tags.length > 0 && <small>{item.tags.join(', ')}</small>}
                  {item.when && <small>{hoursText(item.when)}</small>}
                </li>
              ))}
            </ul>
            {hasMore && (
              <button
                type="button"
                className="secondary"
                onClick={() => setPages((current) => current + 1)}
              >
                Meer tonen
              </button>
            )}
          </>
        )}
      </Loaded>
    </>
  );
}

/** For instance the pages of a presentation. Later changes of the folder do not change the playlist. */
function PlaylistOfFolder({ folder }: { folder: MediaFolder | undefined }) {
  const { tenant } = useTenant();
  const router = useRouter();
  if (!folder) return null;
  const pages = Math.ceil(MAX_PLAYLIST_ITEMS / PAGE_SIZE);
  return (
    <div className="actions">
      <ConfirmButton
        done="Afspeellijst gemaakt"
        about={folder.name}
        harmless
        label="Afspeellijst maken van deze map"
        question={`Een afspeellijst maken met wat nu in ${folder.name} staat, op volgorde van naam? Je kunt ze daarna nog aanpassen.`}
        confirmLabel="Ja, maken"
        onConfirm={async () => {
          const filter = { ...NO_FILTER, folder: folder.id };
          const { items } = await loadMedia(tenant.id, filter, pages);
          const ready = byName(
            items.filter(({ status, kind }) => status === 'ready' && kind !== 'audio'),
            ({ name }) => name,
          );
          const body = { name: folder.name };
          const { id } = playlistSchema.parse(await callApi('/playlists', 'POST', body, tenant.id));
          const wanted = ready.slice(0, MAX_PLAYLIST_ITEMS).map((it) => ({ mediaId: it.id }));
          await callApi(`/playlists/${id}`, 'PATCH', { items: wanted }, tenant.id);
          router.push(`/klanten/${tenant.id}/afspeellijsten/${id}`);
        }}
      />
    </div>
  );
}
