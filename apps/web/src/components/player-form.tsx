'use client';

import { locationSchema, pageSchema, type Player, screenGroupSchema } from '@dsignos/contracts';
import { useCallback } from 'react';
import { fetchAll } from '../lib/api';
import { byName } from '../lib/labels';
import { ApiForm, field } from './api-form';
import { Loaded, useResource } from './resource';
import { useTenant } from './tenant';

const locationPages = pageSchema(locationSchema);
const groupPages = pageSchema(screenGroupSchema);

interface Props {
  /** The player to change, or nothing for a new one. */
  player?: Player;
  onSave: (body: object) => Promise<void>;
}

export function PlayerForm({ player, onSave }: Props) {
  const { tenant } = useTenant();
  const choices = useResource(
    useCallback(
      () =>
        Promise.all([
          fetchAll('/locations', locationPages, tenant.id),
          fetchAll('/screen-groups', groupPages, tenant.id),
        ]),
      [tenant.id],
    ),
  );
  return (
    <Loaded resource={choices}>
      {([locations, groups]) => (
        <ApiForm
          done={player ? 'Gegevens opgeslagen' : 'Player toegevoegd'}
          about={(data) => field(data, 'name')}
          submitLabel={player ? 'Wijzigingen opslaan' : 'Player toevoegen'}
          errors={{ 400: 'Controleer de naam. Gebruik maximaal 20 tags van elk 40 tekens.' }}
          onSubmit={(data) =>
            onSave({
              name: field(data, 'name'),
              locationId: field(data, 'locationId') || null,
              screenGroupId: field(data, 'screenGroupId') || null,
              tags: field(data, 'tags')
                .split(',')
                .map((tag) => tag.trim())
                .filter((tag) => tag !== ''),
              ...(player && { outageAlerts: data.has('outageAlerts') }),
            })
          }
        >
          <label>
            Naam van het scherm
            <input name="name" defaultValue={player?.name} maxLength={120} required />
          </label>
          <label>
            Locatie
            <select name="locationId" defaultValue={player?.location?.id ?? ''}>
              <option value="">Geen locatie</option>
              {options(locations)}
            </select>
          </label>
          <label>
            Schermgroep
            <select name="screenGroupId" defaultValue={player?.screenGroup?.id ?? ''}>
              <option value="">Geen groep</option>
              {options(groups)}
            </select>
          </label>
          <label>
            Tags
            <input name="tags" defaultValue={player?.tags.join(', ')} />
            <small>
              Bijvoorbeeld: raam, terras. In een afspeellijst kies je dan wat alleen daar speelt.
            </small>
          </label>
          {player && (
            <label className="check">
              <input type="checkbox" name="outageAlerts" defaultChecked={player.outageAlerts} />
              Mail sturen als dit scherm offline blijft
            </label>
          )}
        </ApiForm>
      )}
    </Loaded>
  );
}

function options(items: { id: string; name: string }[]) {
  return byName(items, ({ name }) => name).map(({ id, name }) => (
    <option key={id} value={id}>
      {name}
    </option>
  ));
}
