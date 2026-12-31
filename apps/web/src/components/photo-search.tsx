'use client';

import { type Photo, photoPageSchema, PHOTOS_OFF } from '@dsignos/contracts';
import { useState } from 'react';
import { callApi } from '../lib/api';
import { describeError } from '../lib/errors';
import { ApiForm, field } from './api-form';
import { useTenant } from './tenant';

const ERRORS = {
  [PHOTOS_OFF]:
    'Gratis foto’s zijn op deze server nog niet ingeschakeld. Vraag het aan de beheerder van DSignOS.',
  409: 'Er is niet genoeg opslag meer voor deze foto.',
  429: 'Er is te veel gezocht. Probeer het over een uur opnieuw.',
  502: 'Pexels antwoordt niet. Probeer het later opnieuw.',
  503: 'Pexels antwoordt niet. Probeer het later opnieuw.',
};

interface Query {
  search: string;
  orientation: string;
  page: number;
}

/** Free photos of Pexels. A chosen one becomes media of the customer. */
export function PhotoSearch({
  folderId,
  onAdded,
}: {
  folderId: string | null;
  onAdded: () => void;
}) {
  const { tenant } = useTenant();
  const [query, setQuery] = useState<Query>();
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [added, setAdded] = useState<ReadonlySet<number>>(new Set());

  const load = async (next: Query) => {
    const { search, orientation, page } = next;
    const parameters = new URLSearchParams({
      ...{ search, page: `${page}` },
      ...(orientation && { orientation }),
    });
    const answer = await callApi(`/photos?${parameters}`, 'GET', undefined, tenant.id);
    const found = photoPageSchema.parse(answer);
    setPhotos((current) => (page === 1 ? found.photos : [...current, ...found.photos]));
    setHasMore(found.hasMore);
    setQuery(next);
  };
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await work();
    } catch (cause) {
      setError(describeError(cause, ERRORS));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Gratis foto’s">
      <p>
        Foto’s van{' '}
        <a href="https://www.pexels.com" target="_blank" rel="noreferrer">
          Pexels
        </a>{' '}
        mag je gratis gebruiken, ook voor je zaak. Laat herkenbare mensen of merken niet lijken aan
        te bevelen wat je verkoopt.
      </p>
      <ApiForm
        done={null}
        submitLabel="Foto’s zoeken"
        errors={ERRORS}
        onSubmit={async (data) => {
          setError(undefined);
          await load({
            ...{ search: field(data, 'photo'), orientation: field(data, 'orientation'), page: 1 },
          });
        }}
      >
        <div className="columns even">
          <label>
            Waarnaar zoek je
            <input name="photo" type="search" minLength={2} maxLength={100} required />
          </label>
          <label>
            Vorm
            <select name="orientation">
              <option value="">alles</option>
              <option value="landscape">liggend</option>
              <option value="portrait">staand</option>
              <option value="square">vierkant</option>
            </select>
          </label>
        </div>
      </ApiForm>
      {error && <p role="alert">{error}</p>}
      {query && photos.length === 0 && <p>Er is niets gevonden.</p>}
      <ul className="media" aria-label="Gevonden foto’s">
        {photos.map(({ id, description, photographer, url, thumbnailUrl }) => (
          <li key={id}>
            <button
              type="button"
              className="pick"
              disabled={busy || added.has(id)}
              onClick={() =>
                void run(async () => {
                  await callApi('/photos/import', 'POST', { id, folderId }, tenant.id);
                  setAdded((current) => new Set(current).add(id));
                  onAdded();
                })
              }
            >
              <span className="thumbnail">
                {/* Pexels asks to load its photos from its own servers. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={thumbnailUrl} alt={description} loading="lazy" />
              </span>
              <span className="file">{added.has(id) ? 'Toegevoegd' : 'Toevoegen aan media'}</span>
            </button>
            <small>
              Foto van{' '}
              <a className="credit" href={url} target="_blank" rel="noreferrer">
                {photographer}
              </a>
            </small>
          </li>
        ))}
      </ul>
      {query && hasMore && (
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => void run(() => load({ ...query, page: query.page + 1 }))}
        >
          Meer foto’s tonen
        </button>
      )}
    </section>
  );
}
