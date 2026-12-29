'use client';

import { appDetailSchema, type AppType, appTypeSchema } from '@dsignos/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { AppForm } from '../../../../../components/app-form';
import { useTenant } from '../../../../../components/tenant';
import { callApi } from '../../../../../lib/api';
import { newDraft } from '../../../../../lib/app-forms';
import { APP_DESCRIPTIONS, APP_LABELS } from '../../../../../lib/labels';

export default function NewAppPage() {
  const { tenant, can } = useTenant();
  const router = useRouter();
  const [type, setType] = useState<AppType>();
  const list = `/klanten/${tenant.id}/apps`;
  return (
    <>
      <p>
        {type ? (
          <button type="button" className="secondary" onClick={() => setType(undefined)}>
            Een andere app kiezen
          </button>
        ) : (
          <Link href={list}>Terug naar apps</Link>
        )}
      </p>
      <h1>{type ? APP_LABELS[type] : 'Welke app wil je maken?'}</h1>
      {!can('content:manage') ? (
        <p>Je rol laat dit niet toe.</p>
      ) : type ? (
        <AppForm
          initial={newDraft(type, APP_LABELS[type], tenant.defaultTimezone)}
          feed={null}
          submitLabel="App opslaan"
          onSave={async (body) => {
            const { id } = appDetailSchema.parse(await callApi('/apps', 'POST', body, tenant.id));
            router.push(`${list}/${id}`);
          }}
        />
      ) : (
        <ul className="choices" aria-label="Soorten apps">
          {appTypeSchema.options.map((option) => (
            <li key={option}>
              <button type="button" className="pick" onClick={() => setType(option)}>
                <strong>{APP_LABELS[option]}</strong>
                <small>{APP_DESCRIPTIONS[option]}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
