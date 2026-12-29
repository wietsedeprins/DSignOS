'use client';

import {
  type Media,
  mediaKindSchema,
  mediaSchema,
  mediaTagsSchema,
  pageSchema,
} from '@dsignos/contracts';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { MediaThumbnail } from '../../../../components/media-thumbnail';
import { MediaUploader } from '../../../../components/media-uploader';
import { Loaded, useResource } from '../../../../components/resource';
import { useTenant } from '../../../../components/tenant';
import { callApi } from '../../../../lib/api';
import { hoursText, MEDIA_STATUS_LABELS } from '../../../../lib/labels';

const mediaPage = pageSchema(mediaSchema);
const PAGE_SIZE = 60;
const CHECKING_POLL_MS = 2_000;
const TYPING_PAUSE_MS = 300;

interface Filter {
  search: string;
  kind: string;
  tag: string;
  archived: boolean;
}

const NO_FILTER: Filter = { search: '', kind: '', tag: '', archived: false };

async function loadMedia(tenantId: string, filter: Filter, pages: number) {
  const items: Media[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < pages && (page === 0 || cursor); page++) {
    const query = new URLSearchParams({ limit: `${PAGE_SIZE}`, archived: `${filter.archived}` });
    for (const name of ['search', 'kind', 'tag'] as const) {
      if (filter[name].trim()) query.set(name, filter[name]);
    }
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
  const change = (changes: Partial<Filter>) => {
    setFilter((current) => ({ ...current, ...changes }));
    setPages(1);
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      setFilter((current) => (current.search === typed ? current : { ...current, search: typed }));
    }, TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  const media = useResource(
    useCallback(async () => {
      const [list, tags] = await Promise.all([
        loadMedia(tenant.id, filter, pages),
        callApi('/media/tags', 'GET', undefined, tenant.id),
      ]);
      return { ...list, tags: mediaTagsSchema.parse(tags) };
    }, [tenant.id, filter, pages]),
    {
      // In support mode every request ends up in the audit log of the customer, so do not repeat it.
      pollMs: ({ items }) => (!support && items.some(isChecking) ? CHECKING_POLL_MS : undefined),
    },
  );
  const filtered = filter.search !== '' || filter.kind !== '' || filter.tag !== '';

  return (
    <>
      <div className="heading">
        <h1>Media</h1>
        {support && (
          <button type="button" className="secondary" onClick={media.reload}>
            Verversen
          </button>
        )}
      </div>
      {can('media:manage') && <MediaUploader onUploaded={media.reload} />}
      <Loaded resource={media}>
        {({ items, hasMore, tags }) => (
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
                  {mediaKindSchema.options.map((kind) => (
                    <option key={kind} value={kind}>
                      {kind === 'image' ? 'Afbeeldingen' : 'Video’s'}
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
            {items.length === 0 && (
              <p>
                {filtered
                  ? 'Er is niets gevonden.'
                  : filter.archived
                    ? 'Het archief is leeg.'
                    : 'Er is nog geen media.'}
              </p>
            )}
            <ul className="media" aria-label="Media">
              {items.map((item) => (
                <li key={item.id}>
                  <Link href={`/klanten/${tenant.id}/media/${item.id}`}>
                    <MediaThumbnail media={item} />
                    <span className="file">{item.name}</span>
                  </Link>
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
