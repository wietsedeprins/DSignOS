'use client';

import { type AdPlacement, adPlacementSchema, pageSchema } from '@dsignos/contracts';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { AdsNav } from '../../../../../components/ads-nav';
import { ApiForm, field } from '../../../../../components/api-form';
import { ConfirmButton } from '../../../../../components/confirm-button';
import { Loaded, useResource } from '../../../../../components/resource';
import { useTenant } from '../../../../../components/tenant';
import { callApi, fetchAll } from '../../../../../lib/api';
import { byName, ORIENTATION_LABELS } from '../../../../../lib/labels';

const placementPages = pageSchema(adPlacementSchema);
const TAKEN = { 409: 'Er is al een reclameplaats met deze naam.' };

export default function PlacementsPage() {
  const { tenant, can, has } = useTenant();
  const [added, setAdded] = useState(0);
  const placements = useResource(
    useCallback(() => fetchAll('/ad-placements', placementPages, tenant.id), [tenant.id]),
  );
  return (
    <>
      <h1>Reclameplaatsen</h1>
      <AdsNav />
      <p>
        Een reclameplaats zet je in een afspeellijst, tussen je eigen inhoud. Daar komt telkens één
        advertentie. Is er niets geboekt, dan speelt je eigen inhoud gewoon door.
      </p>
      <Loaded resource={placements}>
        {(all) =>
          all.length === 0 ? (
            <p>Er zijn nog geen reclameplaatsen.</p>
          ) : (
            <ul className="cards" aria-label="Reclameplaatsen">
              {byName(all, ({ name }) => name).map((placement) => (
                <Card
                  key={JSON.stringify(placement)}
                  placement={placement}
                  onChange={placements.reload}
                />
              ))}
            </ul>
          )
        }
      </Loaded>
      {can('ads:manage') && has('ads') && (
        <section className="narrow">
          <h2>Reclameplaats toevoegen</h2>
          <ApiForm
            done="Reclameplaats toegevoegd"
            about={(data) => field(data, 'name')}
            key={added}
            submitLabel="Reclameplaats toevoegen"
            errors={TAKEN}
            onSubmit={async (data) => {
              await callApi('/ad-placements', 'POST', toInput(data), tenant.id);
              setAdded((value) => value + 1);
              placements.reload();
            }}
          >
            <Fields />
          </ApiForm>
        </section>
      )}
    </>
  );
}

const toInput = (data: FormData) => ({
  name: field(data, 'name'),
  orientation: field(data, 'orientation'),
  durationMs: Number(field(data, 'seconds')) * 1000,
});

function Fields({ placement }: { placement?: AdPlacement }) {
  return (
    <>
      <label>
        Naam
        <input name="name" defaultValue={placement?.name} maxLength={120} required />
      </label>
      <label>
        Stand
        <select name="orientation" defaultValue={placement?.orientation ?? 'landscape'}>
          {Object.entries(ORIENTATION_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Seconden
        <input
          name="seconds"
          type="number"
          min={3}
          max={120}
          defaultValue={(placement?.durationMs ?? 10_000) / 1000}
          required
        />
        <small>Zo lang staat een afbeelding er. Een video mag niet langer duren.</small>
      </label>
    </>
  );
}

function Card({ placement, onChange }: { placement: AdPlacement; onChange: () => void }) {
  const { tenant, can } = useTenant();
  const { name, orientation, durationMs, playlists, bookingCount } = placement;
  const path = `/ad-placements/${placement.id}`;
  return (
    <li>
      <h2>{name}</h2>
      <p>
        {ORIENTATION_LABELS[orientation]}, {durationMs / 1000} seconden · {bookingCount}{' '}
        {bookingCount === 1 ? 'boeking' : 'boekingen'}
      </p>
      <p>
        {playlists.length === 0 ? 'Staat nog in geen enkele afspeellijst.' : 'Staat in '}
        {playlists.map(({ id, name }, index) => (
          <span key={id}>
            {index > 0 && ', '}
            <Link href={`/klanten/${tenant.id}/afspeellijsten/${id}`}>{name}</Link>
          </span>
        ))}
      </p>
      {can('ads:manage') && (
        <>
          {playlists.length + bookingCount === 0 && (
            <ConfirmButton
              done="Reclameplaats verwijderd"
              about={name}
              label="Verwijderen"
              question={`${name} definitief verwijderen?`}
              confirmLabel="Ja, verwijderen"
              errors={{ 409: 'Deze plaats wordt nog gebruikt.' }}
              onConfirm={async () => {
                await callApi(path, 'DELETE', undefined, tenant.id);
                onChange();
              }}
            />
          )}
          <details>
            <summary>Wijzigen</summary>
            <ApiForm
              done="Reclameplaats opgeslagen"
              about={(data) => field(data, 'name')}
              submitLabel="Opslaan"
              errors={TAKEN}
              onSubmit={async (data) => {
                await callApi(path, 'PATCH', toInput(data), tenant.id);
                onChange();
              }}
            >
              <Fields placement={placement} />
            </ApiForm>
          </details>
        </>
      )}
    </li>
  );
}
