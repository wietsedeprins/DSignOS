'use client';

import { locationSchema, pageSchema } from '@dsignos/contracts';
import Link from 'next/link';
import { useCallback } from 'react';
import { Loaded, useResource } from '../../../../components/resource';
import { useTenant } from '../../../../components/tenant';
import { fetchAll } from '../../../../lib/api';
import { byName, LOCATION_TYPE_LABELS } from '../../../../lib/labels';

const locationPages = pageSchema(locationSchema);

export default function LocationsPage() {
  const { tenant, can } = useTenant();
  const base = `/klanten/${tenant.id}/locaties`;
  const locations = useResource(
    useCallback(() => fetchAll('/locations', locationPages, tenant.id), [tenant.id]),
  );
  return (
    <>
      <div className="heading">
        <h1>Locaties</h1>
        {can('locations:manage') && (
          <Link href={`${base}/nieuw`} className="button">
            Locatie toevoegen
          </Link>
        )}
      </div>
      <Loaded resource={locations}>
        {(all) =>
          all.length === 0 ? (
            <p>Er zijn nog geen locaties.</p>
          ) : (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Naam</th>
                    <th scope="col">Adres</th>
                    <th scope="col">Soort</th>
                    <th scope="col">Tijdzone</th>
                  </tr>
                </thead>
                <tbody>
                  {byName(all, ({ name }) => name).map(({ address, ...location }) => (
                    <tr key={location.id}>
                      <td>
                        {can('locations:manage') ? (
                          <Link href={`${base}/${location.id}`}>{location.name}</Link>
                        ) : (
                          location.name
                        )}
                      </td>
                      <td>
                        {[address.street, [address.postalCode, address.city].join(' ').trim()]
                          .filter(Boolean)
                          .join(', ') || 'Niet ingevuld'}
                      </td>
                      <td>{LOCATION_TYPE_LABELS[location.locationType]}</td>
                      <td>{location.timezone}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
      </Loaded>
    </>
  );
}
