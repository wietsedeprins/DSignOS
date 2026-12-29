'use client';

import { type Media, mediaFoldersSchema, mediaSchema, pageSchema } from '@dsignos/contracts';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../lib/api';
import { folderOptions } from '../lib/folders';
import { MediaThumbnail } from './media-thumbnail';
import { Loaded, useResource } from './resource';
import { useTenant } from './tenant';

const mediaPage = pageSchema(mediaSchema);
const LIMIT = 30;
const TYPING_PAUSE_MS = 300;

interface Props {
  onPick: (media: Media) => void;
  /** Without this, everything that a screen can show. */
  kind?: 'shown' | 'image' | 'audio';
}

/** Finds media that is ready for use. Every click on a picture chooses it. */
export function MediaPicker({ onPick, kind = 'shown' }: Props) {
  const { tenant } = useTenant();
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const [folder, setFolder] = useState('');
  const folders = useResource(
    useCallback(
      async () =>
        mediaFoldersSchema.parse(await callApi('/media-folders', 'GET', undefined, tenant.id)),
      [tenant.id],
    ),
  );
  const media = useResource(
    useCallback(async () => {
      const query = new URLSearchParams({
        ...{ limit: `${LIMIT}`, kind },
        ...(search && { search }),
        ...(folder && { folder }),
      });
      return mediaPage.parse(await callApi(`/media?${query}`, 'GET', undefined, tenant.id));
    }, [tenant.id, search, folder, kind]),
  );
  return (
    <div className="picker">
      <label>
        {kind === 'audio' ? 'Muziek zoeken' : 'Media zoeken'}
        <input
          type="search"
          value={typed}
          maxLength={120}
          onChange={(event) => setTyped(event.target.value)}
        />
      </label>
      {folders.status === 'ready' && folders.data.length > 0 && (
        <label>
          In map
          <select value={folder} onChange={({ target }) => setFolder(target.value)}>
            <option value="">Overal</option>
            {folderOptions(folders.data).map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
      <Loaded resource={media}>
        {({ items, nextCursor }) => {
          const ready = items.filter(({ status }) => status === 'ready');
          return (
            <>
              {ready.length === 0 && (
                <p>
                  {search || folder
                    ? 'Er is niets gevonden.'
                    : kind === 'audio'
                      ? 'Er is nog geen muziek klaar voor gebruik. Upload ze eerst bij Media.'
                      : 'Er is nog geen media klaar voor gebruik.'}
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
