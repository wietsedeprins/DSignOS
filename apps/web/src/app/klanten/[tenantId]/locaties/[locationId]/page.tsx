'use client';

import { locationSchema } from '@dsignos/contracts';
import { useParams, useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { ConfirmButton } from '../../../../../components/confirm-button';
import { LocationHoursForm } from '../../../../../components/location-hours-form';
import { LocationForm } from '../../../../../components/location-form';
import { Loaded, useResource } from '../../../../../components/resource';
import { useTenant } from '../../../../../components/tenant';
import { callApi } from '../../../../../lib/api';

export default function LocationPage() {
  const { can } = useTenant();
  const { locationId } = useParams<{ locationId: string }>();
  if (!can('locations:manage')) return <p role="alert">Je rol laat dit niet toe.</p>;
  return <EditLocation key={locationId} locationId={locationId} />;
}

function EditLocation({ locationId }: { locationId: string }) {
  const router = useRouter();
  const { tenant } = useTenant();
  const path = `/locations/${encodeURIComponent(locationId)}`;
  const location = useResource(
    useCallback(
      async () => locationSchema.parse(await callApi(path, 'GET', undefined, tenant.id)),
      [path, tenant.id],
    ),
  );
  const toList = () => router.push(`/klanten/${tenant.id}/locaties`);
  return (
    // 400: the address of this page does not hold a valid id.
    <Loaded resource={location} errors={{ 400: 'Deze locatie bestaat niet.' }}>
      {(data) => (
        <div className="narrow">
          <h1>{data.name}</h1>
          <LocationForm
            location={data}
            defaultTimezone={tenant.defaultTimezone}
            onSave={async (body) => {
              await callApi(path, 'PATCH', body, tenant.id);
              toList();
            }}
          />
          <h2>Openingsuren</h2>
          <LocationHoursForm
            location={data}
            onSave={async (body) => {
              await callApi(path, 'PATCH', body, tenant.id);
              location.reload();
            }}
          />
          <hr />
          <ConfirmButton
            done="Locatie verwijderd"
            about={data.name}
            label="Locatie verwijderen"
            question={`${data.name} definitief verwijderen?`}
            confirmLabel="Ja, verwijderen"
            errors={{ 409: 'Er staan nog players op deze locatie. Verplaats die eerst.' }}
            onConfirm={async () => {
              await callApi(path, 'DELETE', undefined, tenant.id);
              toList();
            }}
          />
        </div>
      )}
    </Loaded>
  );
}
