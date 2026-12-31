'use client';

import { pageSchema, type ScreenGroup, screenGroupSchema } from '@dsignos/contracts';
import { useCallback, useState } from 'react';
import { ApiForm, field } from '../../../../../components/api-form';
import { ConfirmButton } from '../../../../../components/confirm-button';
import { GroupSyncForm } from '../../../../../components/group-sync';
import { GroupCommands } from '../../../../../components/player-commands';
import { Loaded, useResource } from '../../../../../components/resource';
import { useTenant } from '../../../../../components/tenant';
import { callApi, fetchAll } from '../../../../../lib/api';
import { byName, SYNC_LABELS } from '../../../../../lib/labels';

const groupPages = pageSchema(screenGroupSchema);
const TAKEN = { 409: 'Er is al een schermgroep met deze naam.' };

export default function ScreenGroupsPage() {
  const { tenant, can } = useTenant();
  const manage = can('players:manage');
  const [added, setAdded] = useState(0);
  const groups = useResource(
    useCallback(() => fetchAll('/screen-groups', groupPages, tenant.id), [tenant.id]),
  );
  return (
    <>
      <h1>Schermgroepen</h1>
      <Loaded resource={groups}>
        {(all) =>
          all.length === 0 ? (
            <p>Er zijn nog geen schermgroepen.</p>
          ) : (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Naam</th>
                    <th scope="col">Players</th>
                    {manage && <th scope="col">Verwijderen</th>}
                  </tr>
                </thead>
                <tbody>
                  {byName(all, ({ name }) => name).map((group) => (
                    <GroupRow
                      key={`${group.id} ${group.name}`}
                      group={group}
                      manage={manage}
                      onChange={groups.reload}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
      </Loaded>
      {manage && groups.status === 'ready' && groups.data.length > 0 && (
        <section className="medium">
          <h2>Samen spelen</h2>
          <p>
            Laat de schermen van een groep precies gelijk lopen, of maak er één groot beeld van. Dat
            werkt het best als alle players met een kabel in hetzelfde netwerk zitten.
          </p>
          {byName(groups.data, ({ name }) => name).map((group) => (
            <GroupSync
              key={JSON.stringify([group.id, group.sync])}
              group={group}
              onChange={groups.reload}
            />
          ))}
        </section>
      )}
      {manage && groups.status === 'ready' && <GroupCommands groups={groups.data} />}
      {manage && (
        <section className="narrow">
          <h2>Schermgroep toevoegen</h2>
          <ApiForm
            done="Schermgroep toegevoegd"
            about={(data) => field(data, 'name')}
            // A new key empties the field for the next group.
            key={added}
            submitLabel="Schermgroep toevoegen"
            errors={TAKEN}
            onSubmit={async (data) => {
              await callApi('/screen-groups', 'POST', { name: field(data, 'name') }, tenant.id);
              setAdded((count) => count + 1);
              groups.reload();
            }}
          >
            <label>
              Naam
              <input name="name" maxLength={120} required />
            </label>
          </ApiForm>
        </section>
      )}
    </>
  );
}

interface RowProps {
  group: ScreenGroup;
  manage: boolean;
  onChange: () => void;
}

function GroupRow({ group, manage, onChange }: RowProps) {
  const { tenant } = useTenant();
  const [name, setName] = useState(group.name);
  const path = `/screen-groups/${group.id}`;
  return (
    <tr>
      <td>
        {manage ? (
          <ApiForm
            done="Naam opgeslagen"
            about={name}
            submitLabel="Naam opslaan"
            hideSubmit={name === group.name}
            errors={TAKEN}
            onSubmit={async () => {
              await callApi(path, 'PATCH', { name }, tenant.id);
              onChange();
            }}
          >
            <input
              aria-label={`Naam van ${group.name}`}
              value={name}
              maxLength={120}
              required
              onChange={(event) => setName(event.target.value)}
            />
          </ApiForm>
        ) : (
          group.name
        )}
      </td>
      <td>{group.playerCount}</td>
      {manage && (
        <td>
          <ConfirmButton
            done="Schermgroep verwijderd"
            about={group.name}
            label="Verwijderen"
            question={`${group.name} verwijderen? De players blijven bestaan.`}
            confirmLabel="Ja, verwijderen"
            onConfirm={async () => {
              await callApi(path, 'DELETE', undefined, tenant.id);
              onChange();
            }}
          />
        </td>
      )}
    </tr>
  );
}

function GroupSync({ group, onChange }: Omit<RowProps, 'manage'>) {
  const [open, setOpen] = useState(false);
  return (
    <details open={open} onToggle={({ currentTarget }) => setOpen(currentTarget.open)}>
      <summary>
        {group.name}: {SYNC_LABELS[group.sync.mode]}
      </summary>
      {open && <GroupSyncForm group={group} onChange={onChange} />}
    </details>
  );
}
