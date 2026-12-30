'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback } from 'react';
import { Loaded, useResource } from '../../../../components/resource';
import { useTenant } from '../../../../components/tenant';
import { MAX_MEDIA, searchTenant } from '../../../../lib/search';

export default function SearchPage() {
  const wanted = (useSearchParams().get('q') ?? '').trim();
  return (
    <div className="medium">
      <h1>Zoeken</h1>
      {/* A new key, so that the results of other words do not stay behind. */}
      {wanted ? <Results key={wanted} wanted={wanted} /> : <p>Typ bovenaan wat je zoekt.</p>}
    </div>
  );
}

function Results({ wanted }: { wanted: string }) {
  const { tenant, permissions } = useTenant();
  const base = `/klanten/${tenant.id}`;
  const found = useResource(
    useCallback(
      () => searchTenant(tenant.id, wanted, (permission) => permissions.includes(permission)),
      [tenant.id, wanted, permissions],
    ),
  );
  return (
    <Loaded resource={found}>
      {(groups) =>
        groups.length === 0 ? (
          <p role="status">Niets gevonden voor “{wanted}”.</p>
        ) : (
          groups.map(({ label, items }) => (
            <section key={label} aria-label={label} className="results">
              <h2>{label}</h2>
              <ul className="rows">
                {items.map(({ id, name, path }) => (
                  <li key={id}>
                    <Link href={base + path}>{name}</Link>
                  </li>
                ))}
              </ul>
              {label === 'Media' && items.length === MAX_MEDIA && (
                <small>Dit zijn de eerste {MAX_MEDIA}. Zoek in de bibliotheek voor de rest.</small>
              )}
            </section>
          ))
        )
      }
    </Loaded>
  );
}
