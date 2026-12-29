'use client';

import {
  adPlacementSchema,
  type App,
  appSchema,
  type ContentRef,
  isMusic,
  mediaTagsSchema,
  pageSchema,
} from '@dsignos/contracts';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { callApi, fetchAll } from '../lib/api';
import { byName } from '../lib/labels';
import { type Choice, ContentSelect, loadChoices } from './content-select';
import { Loaded, useResource } from './resource';
import { useTenant } from './tenant';

const placementPages = pageSchema(adPlacementSchema);
const appPages = pageSchema(appSchema);

interface Named {
  id: string;
  name: string;
}

export function TagPicker({ full, onPick }: { full: boolean; onPick: (tag: string) => void }) {
  const { tenant } = useTenant();
  const [tag, setTag] = useState('');
  const tags = useResource(
    useCallback(
      async () => mediaTagsSchema.parse(await callApi('/media/tags', 'GET', undefined, tenant.id)),
      [tenant.id],
    ),
  );
  return (
    <>
      <h2>Vullen op tag</h2>
      <p>
        Alle media met deze tag speelt mee, op naam. Geef je later een ander bestand die tag, dan
        komt het er vanzelf bij, zonder opnieuw te publiceren.
      </p>
      <Loaded resource={tags}>
        {(all) =>
          all.length === 0 ? (
            <p>Er zijn nog geen tags. Je geeft media een tag op de pagina van het bestand.</p>
          ) : (
            <div className="inline">
              <select aria-label="Tag" value={tag} onChange={({ target }) => setTag(target.value)}>
                <option value="">Kies een tag</option>
                {all.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
              <button
                type="button"
                className="secondary"
                disabled={tag === '' || full}
                onClick={() => {
                  onPick(tag);
                  setTag('');
                }}
              >
                Tag toevoegen
              </button>
            </div>
          )
        }
      </Loaded>
      {full && <small>Meer tags kunnen er niet in één lijst.</small>}
    </>
  );
}

/** Other playlists, and layouts. */
export function ContentPicker({
  playlistId,
  onPick,
}: {
  playlistId: string;
  onPick: (choice: Choice) => void;
}) {
  const { tenant } = useTenant();
  const [value, setValue] = useState<ContentRef | null>(null);
  const choices = useResource(useCallback(() => loadChoices(tenant.id), [tenant.id]));
  return (
    <>
      <h2>Afspeellijst of schermindeling toevoegen</h2>
      <p>Die speelt dan hier mee. Publiceer je haar opnieuw, dan verandert ze ook hier.</p>
      <Loaded resource={choices}>
        {(all) => {
          const others = all.filter(({ id }) => id !== playlistId);
          const choice = others.find(({ id }) => id === value?.id);
          return others.length === 0 ? (
            <p>Er is nog geen andere afspeellijst of schermindeling.</p>
          ) : (
            <div className="inline">
              <ContentSelect
                choices={others}
                value={value}
                none="Kies een afspeellijst of schermindeling"
                label="Afspeellijst of schermindeling"
                onChange={setValue}
              />
              <button
                type="button"
                className="secondary"
                disabled={!choice}
                onClick={() => {
                  if (choice) onPick(choice);
                  setValue(null);
                }}
              >
                Aan de lijst toevoegen
              </button>
            </div>
          );
        }}
      </Loaded>
    </>
  );
}

export function AppPicker({ onPick }: { onPick: (app: App) => void }) {
  const { tenant } = useTenant();
  const apps = useResource(useCallback(() => fetchAll('/apps', appPages, tenant.id), [tenant.id]));
  return (
    <>
      <h2>App toevoegen</h2>
      <p>
        Een klok, het weer, een webpagina, live beeld en meer.{' '}
        <Link href={`/klanten/${tenant.id}/apps`}>Beheer de apps</Link>
      </p>
      <Loaded resource={apps}>
        {(all) =>
          !all.some(({ app }) => !isMusic(app)) ? (
            <p>Er zijn nog geen apps.</p>
          ) : (
            <div className="actions">
              {byName(
                all.filter(({ app }) => !isMusic(app)),
                ({ name }) => name,
              ).map((app) => (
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

export function AdPlacePicker({ onPick }: { onPick: (placement: Named) => void }) {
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
