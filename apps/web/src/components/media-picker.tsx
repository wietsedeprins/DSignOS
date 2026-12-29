'use client';

import { type Media, mediaSchema, pageSchema } from '@dsignos/contracts';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../lib/api';
import { MediaThumbnail } from './media-thumbnail';
import { Loaded, useResource } from './resource';
import { useTenant } from './tenant';

const mediaPage = pageSchema(mediaSchema);
const LIMIT = 30;
const TYPING_PAUSE_MS = 300;

/** Finds media that is ready for use. Every click on a picture chooses it. */
export function MediaPicker({ onPick }: { onPick: (media: Media) => void }) {
  const { tenant } = useTenant();
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const media = useResource(
    useCallback(async () => {
      const query = new URLSearchParams({ limit: `${LIMIT}`, ...(search && { search }) });
      return mediaPage.parse(await callApi(`/media?${query}`, 'GET', undefined, tenant.id));
    }, [tenant.id, search]),
  );
  return (
    <div className="picker">
      <label>
        Media zoeken
        <input
          type="search"
          value={typed}
          maxLength={120}
          onChange={(event) => setTyped(event.target.value)}
        />
      </label>
      <Loaded resource={media}>
        {({ items, nextCursor }) => {
          const ready = items.filter(({ status }) => status === 'ready');
          return (
            <>
              {ready.length === 0 && (
                <p>
                  {search ? 'Er is niets gevonden.' : 'Er is nog geen media klaar voor gebruik.'}
                </p>
              )}
              <ul className="media" aria-label="Media om te kiezen">
                {ready.map((item) => (
                  <li key={item.id}>
                    <button type="button" className="pick" onClick={() => onPick(item)}>
                      <MediaThumbnail media={item} />
                      <span className="file">{item.name}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {nextCursor && <small>Dit zijn de nieuwste. Zoek op naam om meer te vinden.</small>}
            </>
          );
        }}
      </Loaded>
    </div>
  );
}
