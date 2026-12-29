'use client';

import { type Layout, layoutSchema, pageSchema } from '@dsignos/contracts';
import Link from 'next/link';
import { useCallback } from 'react';
import { Loaded, useResource } from '../../../../components/resource';
import { useTenant } from '../../../../components/tenant';
import { fetchAll } from '../../../../lib/api';
import { byName, publicationText } from '../../../../lib/labels';
import { sizeText } from '../../../../lib/layouts';

const layoutPages = pageSchema(layoutSchema);

export default function LayoutsPage() {
  const { tenant, can } = useTenant();
  const base = `/klanten/${tenant.id}/schermindelingen`;
  const layouts = useResource(
    useCallback(() => fetchAll('/layouts', layoutPages, tenant.id), [tenant.id]),
  );
  return (
    <>
      <div className="heading">
        <h1>Schermindelingen</h1>
        {can('content:manage') && (
          <Link href={`${base}/nieuw`} className="button">
            Schermindeling maken
          </Link>
        )}
      </div>
      <p>Ontwerp wat er op een scherm staat, met foto’s, tekst, vormen, afspeellijsten en apps.</p>
      <Loaded resource={layouts}>
        {(all) => {
          const [templates, others] = [true, false].map((wanted) =>
            byName(
              all.filter(({ isTemplate }) => isTemplate === wanted),
              ({ name }) => name,
            ),
          );
          return (
            <>
              {others?.length ? (
                <LayoutTable layouts={others} base={base} />
              ) : (
                <p>Er zijn nog geen schermindelingen.</p>
              )}
              {templates && templates.length > 0 && (
                <section>
                  <h2>Eigen sjablonen</h2>
                  <LayoutTable layouts={templates} base={base} />
                </section>
              )}
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function LayoutTable({ layouts, base }: { layouts: Layout[]; base: string }) {
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">Naam</th>
            <th scope="col">Formaat</th>
            <th scope="col">Onderdelen</th>
            <th scope="col">Gepubliceerd</th>
          </tr>
        </thead>
        <tbody>
          {layouts.map((layout) => (
            <tr key={layout.id}>
              <td>
                <Link href={`${base}/${layout.id}`}>{layout.name}</Link>
              </td>
              <td>{sizeText(layout)}</td>
              <td>{layout.zoneCount}</td>
              <td>{layout.isTemplate ? 'sjabloon' : publicationText(layout)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
