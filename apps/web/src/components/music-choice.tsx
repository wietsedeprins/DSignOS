'use client';

import { appSchema, isMusic, pageSchema } from '@dsignos/contracts';
import Link from 'next/link';
import { useCallback } from 'react';
import { fetchAll } from '../lib/api';
import { APP_LABELS, byName } from '../lib/labels';
import { Loaded, useResource } from './resource';
import { useTenant } from './tenant';

const appPages = pageSchema(appSchema);

interface Props {
  value: string | null;
  disabled?: boolean;
  onChange: (appId: string | null) => void;
}

/** The music behind a playlist or layout. */
export function MusicChoice({ value, disabled = false, onChange }: Props) {
  const { tenant } = useTenant();
  const apps = useResource(useCallback(() => fetchAll('/apps', appPages, tenant.id), [tenant.id]));
  return (
    <Loaded resource={apps}>
      {(all) => {
        const music = all.filter(({ app }) => isMusic(app));
        return music.length === 0 ? (
          <p>
            Wil je muziek op de achtergrond?{' '}
            <Link href={`/klanten/${tenant.id}/apps/nieuw`}>Maak een app</Link> van de soort Radio
            of Eigen muziek.
          </p>
        ) : (
          <label>
            Achtergrondmuziek
            <select
              value={value ?? ''}
              disabled={disabled}
              onChange={({ target }) => onChange(target.value || null)}
            >
              <option value="">Geen</option>
              {byName(music, ({ name }) => name).map(({ id, name, app }) => (
                <option key={id} value={id}>
                  {name} ({APP_LABELS[app.type].toLowerCase()})
                </option>
              ))}
            </select>
            <small>
              Speelt als dit het hele scherm vult. Video’s zijn dan stil, ook die van reclame.
            </small>
          </label>
        );
      }}
    </Loaded>
  );
}
