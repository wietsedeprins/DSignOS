'use client';

import { layoutSchema, orientationSchema, pageSchema } from '@dsignos/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { ApiForm, field } from '../../../../components/api-form';
import { Loaded, useResource } from '../../../../components/resource';
import { useTenant } from '../../../../components/tenant';
import { callApi, fetchAll } from '../../../../lib/api';
import { byName, ORIENTATION_LABELS, publicationText } from '../../../../lib/labels';

const layoutPages = pageSchema(layoutSchema);

export default function LayoutsPage() {
  const { tenant, can } = useTenant();
  const router = useRouter();
  const base = `/klanten/${tenant.id}/schermindelingen`;
  const layouts = useResource(
    useCallback(() => fetchAll('/layouts', layoutPages, tenant.id), [tenant.id]),
  );
  return (
    <>
      <h1>Schermindelingen</h1>
      <p>Verdeel een scherm in zones, bijvoorbeeld een menu met een logo en een klok.</p>
      <Loaded resource={layouts}>
        {(all) =>
          all.length === 0 ? (
            <p>Er zijn nog geen schermindelingen.</p>
          ) : (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Naam</th>
                    <th scope="col">Stand</th>
                    <th scope="col">Zones</th>
                    <th scope="col">Gepubliceerd</th>
                  </tr>
                </thead>
                <tbody>
                  {byName(all, ({ name }) => name).map((layout) => (
                    <tr key={layout.id}>
                      <td>
                        <Link href={`${base}/${layout.id}`}>{layout.name}</Link>
                      </td>
                      <td>{ORIENTATION_LABELS[layout.orientation]}</td>
                      <td>{layout.zoneCount}</td>
                      <td>{publicationText(layout)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
      </Loaded>
      {can('content:manage') && (
        <section className="narrow">
          <h2>Schermindeling maken</h2>
          <ApiForm
            submitLabel="Schermindeling maken"
            onSubmit={async (data) => {
              const body = { name: field(data, 'name'), orientation: field(data, 'orientation') };
              const { id } = layoutSchema.parse(await callApi('/layouts', 'POST', body, tenant.id));
              router.push(`${base}/${id}`);
            }}
          >
            <label>
              Naam
              <input name="name" maxLength={120} required />
            </label>
            <label>
              Stand van het scherm
              <select name="orientation">
                {orientationSchema.options.map((value) => (
                  <option key={value} value={value}>
                    {ORIENTATION_LABELS[value]}
                  </option>
                ))}
              </select>
              <small>Dit kun je later niet meer wijzigen.</small>
            </label>
          </ApiForm>
        </section>
      )}
    </>
  );
}
