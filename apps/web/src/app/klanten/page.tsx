'use client';

import Link from 'next/link';
import { Loaded, useResource } from '../../components/resource';
import { useSession } from '../../components/session';
import { loadTenants } from '../../components/support-form';
import { byName, STATUS_LABELS } from '../../lib/labels';

export default function CustomersPage() {
  const { platformRole } = useSession().me.user;
  const tenants = useResource(loadTenants);
  return (
    <>
      <div className="heading">
        <h1>Klanten</h1>
        {platformRole === 'platform_admin' && (
          <Link href="/klanten/nieuw" className="button">
            Klant toevoegen
          </Link>
        )}
      </div>
      <Loaded resource={tenants}>
        {(all) =>
          all.length === 0 ? (
            <p>Er zijn nog geen klanten.</p>
          ) : (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Naam</th>
                    <th scope="col">Korte naam</th>
                    <th scope="col">Status</th>
                    <th scope="col">Klant sinds</th>
                    {platformRole === 'platform_admin' && <th scope="col">Contract</th>}
                  </tr>
                </thead>
                <tbody>
                  {byName(all, ({ name }) => name).map((tenant) => (
                    <tr key={tenant.id}>
                      <td>
                        <Link href={`/klanten/${tenant.id}`}>{tenant.name}</Link>
                      </td>
                      <td>{tenant.slug}</td>
                      <td>{STATUS_LABELS[tenant.status]}</td>
                      <td>{new Date(tenant.createdAt).toLocaleDateString('nl-BE')}</td>
                      {platformRole === 'platform_admin' && (
                        <td>
                          <Link
                            href={`/facturatie/klanten/${tenant.id}`}
                            aria-label={`Contract van ${tenant.name}`}
                          >
                            Bekijken
                          </Link>
                        </td>
                      )}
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
