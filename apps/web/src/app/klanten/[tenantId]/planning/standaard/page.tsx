'use client';

import {
  type ContentRef,
  defaultContentSchema,
  type DefaultScope,
  pageSchema,
  playerSchema,
  screenGroupSchema,
} from '@dsignos/contracts';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { ContentSelect, loadChoices } from '../../../../../components/content-select';
import { Loaded, useResource } from '../../../../../components/resource';
import { useTenant } from '../../../../../components/tenant';
import { callApi, fetchAll } from '../../../../../lib/api';
import { describeError } from '../../../../../lib/errors';
import { byName } from '../../../../../lib/labels';
import { notifyDone, notifyFailed } from '../../../../../lib/notices';

const playerPages = pageSchema(playerSchema);
const groupPages = pageSchema(screenGroupSchema);
const keyOf = (scope: DefaultScope) => (scope.type === 'tenant' ? 'tenant' : scope.id);

export default function DefaultContentPage() {
  const { tenant, can } = useTenant();
  const [error, setError] = useState<string>();
  const resource = useResource(
    useCallback(
      () =>
        Promise.all([
          callApi('/default-content', 'GET', undefined, tenant.id).then((answer) =>
            defaultContentSchema.parse(answer),
          ),
          loadChoices(tenant.id),
          fetchAll('/players', playerPages, tenant.id),
          fetchAll('/screen-groups', groupPages, tenant.id),
        ]),
      [tenant.id],
    ),
  );

  async function save(scope: DefaultScope, content: ContentRef | null) {
    setError(undefined);
    try {
      await callApi('/default-content', 'PUT', { scope, content }, tenant.id);
      notifyDone('Standaardinhoud opgeslagen');
    } catch (cause) {
      const text = describeError(cause);
      setError(text);
      notifyFailed('Niet opgeslagen', text);
    }
    resource.reload();
  }

  return (
    <>
      <p>
        <Link href={`/klanten/${tenant.id}/planning`}>Terug naar planning</Link>
      </p>
      <h1>Standaardinhoud</h1>
      <p>
        Dit speelt als er niets gepland is. De keuze voor een scherm zelf gaat voor op die van zijn
        groep, en die gaat voor op de keuze voor alle schermen.
      </p>
      {error && <p role="alert">{error}</p>}
      <Loaded resource={resource}>
        {([defaults, choices, players, groups]) => {
          const chosen = new Map(defaults.map(({ scope, content }) => [keyOf(scope), content]));
          const row = (scope: DefaultScope, name: string, kind: string, none: string) => (
            <tr key={keyOf(scope)}>
              <td>
                {name}
                <small>{kind}</small>
              </td>
              <td>
                {can('schedules:manage') ? (
                  <ContentSelect
                    label={`Standaardinhoud voor ${name}`}
                    choices={choices}
                    value={chosen.get(keyOf(scope)) ?? null}
                    none={none}
                    onChange={(content) => void save(scope, content)}
                  />
                ) : (
                  (chosen.get(keyOf(scope))?.name ?? none)
                )}
              </td>
            </tr>
          );
          return (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Voor</th>
                    <th scope="col">Speelt standaard</th>
                  </tr>
                </thead>
                <tbody>
                  {row({ type: 'tenant' }, 'Alle schermen', 'algemeen', 'Niets')}
                  {byName(groups, ({ name }) => name).map(({ id, name }) =>
                    row({ type: 'screen_group', id }, name, 'schermgroep', 'Zoals alle schermen'),
                  )}
                  {byName(players, ({ name }) => name).map(({ id, name, screenGroup }) =>
                    row(
                      { type: 'player', id },
                      name,
                      'scherm',
                      screenGroup ? `Zoals groep ${screenGroup.name}` : 'Zoals alle schermen',
                    ),
                  )}
                </tbody>
              </table>
            </div>
          );
        }}
      </Loaded>
    </>
  );
}
