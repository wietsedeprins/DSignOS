'use client';

import {
  type Moment,
  momentsSchema,
  pageSchema,
  playerSchema,
  screenGroupSchema,
} from '@dsignos/contracts';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { ConfirmButton } from '../../../../../components/confirm-button';
import { MomentForm, type MomentOptions } from '../../../../../components/moment-form';
import { Loaded, useResource } from '../../../../../components/resource';
import { useTenant } from '../../../../../components/tenant';
import { callApi, fetchAll } from '../../../../../lib/api';
import { hoursText, momentText, namesText } from '../../../../../lib/labels';

const playerPages = pageSchema(playerSchema);
const groupPages = pageSchema(screenGroupSchema);

export default function MomentsPage() {
  const { tenant, can } = useTenant();
  const [added, setAdded] = useState(0);
  const resource = useResource(
    useCallback(async () => {
      const [moments, players, groups] = await Promise.all([
        callApi('/moments', 'GET', undefined, tenant.id),
        fetchAll('/players', playerPages, tenant.id),
        fetchAll('/screen-groups', groupPages, tenant.id),
      ]);
      return { moments: momentsSchema.parse(moments), options: { players, groups } };
    }, [tenant.id]),
  );
  return (
    <>
      <p>
        <Link href={`/klanten/${tenant.id}/planning`}>Terug naar planning</Link>
      </p>
      <h1>Volume en tv-ingang</h1>
      <p>
        Zet het geluid op vaste uren harder of zachter, of laat de tv tijdens een match
        overschakelen naar de decoder. Daarna is alles vanzelf weer gewoon. Overlappen er twee, dan
        telt het nieuwste.
      </p>
      <Loaded resource={resource}>
        {({ moments, options }) => (
          <>
            {moments.length === 0 ? (
              <p>Er zijn nog geen momenten.</p>
            ) : (
              <ul className="cards" aria-label="Momenten">
                {moments.map((moment) => (
                  <Card
                    key={JSON.stringify(moment)}
                    {...{ moment, options, onChange: resource.reload }}
                  />
                ))}
              </ul>
            )}
            {can('schedules:manage') && (
              <section className="narrow" aria-label="Moment toevoegen">
                <h2>Moment toevoegen</h2>
                <MomentForm
                  key={added}
                  options={options}
                  onSave={async (body) => {
                    await callApi('/moments', 'POST', body, tenant.id);
                    setAdded((value) => value + 1);
                    resource.reload();
                  }}
                />
              </section>
            )}
          </>
        )}
      </Loaded>
    </>
  );
}

interface CardProps {
  moment: Moment;
  options: MomentOptions;
  onChange: () => void;
}

function Card({ moment, options, onChange }: CardProps) {
  const { tenant, can } = useTenant();
  const { id, name, action, when, targets, enabled } = moment;
  const path = `/moments/${id}`;
  return (
    <li>
      <h2>{name}</h2>
      <p>
        {momentText(action)}, {hoursText(when)}
        {!enabled && ' · staat uit'}
      </p>
      <p>
        Voor{' '}
        {targets.length === 0 ? 'geen enkel scherm meer' : namesText(targets.map((it) => it.name))}.
      </p>
      {can('schedules:manage') && (
        <>
          <ConfirmButton
            done="Moment verwijderd"
            about={name}
            label="Verwijderen"
            question={`${name} definitief verwijderen?`}
            confirmLabel="Ja, verwijderen"
            onConfirm={async () => {
              await callApi(path, 'DELETE', undefined, tenant.id);
              onChange();
            }}
          />
          <details>
            <summary>Wijzigen</summary>
            <MomentForm
              {...{ moment, options }}
              onSave={async (body) => {
                await callApi(path, 'PUT', body, tenant.id);
                onChange();
              }}
            />
          </details>
        </>
      )}
    </li>
  );
}
