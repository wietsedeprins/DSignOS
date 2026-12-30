'use client';

import { appDetailSchema, type AppType, appTypeSchema } from '@dsignos/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { AppForm } from '../../../../../components/app-form';
import { useTenant } from '../../../../../components/tenant';
import { callApi } from '../../../../../lib/api';
import { newDraft } from '../../../../../lib/app-forms';
import { APP_DESCRIPTIONS, APP_LABELS } from '../../../../../lib/labels';

export default function NewAppPage() {
  const { tenant, can } = useTenant();
  const router = useRouter();
  const [type, setType] = useState<AppType>();
  const made = useRef<string>(undefined);
  const list = `/klanten/${tenant.id}/apps`;
  return (
    <>
      <p>
        {type ? (
          <button
            type="button"
            className="secondary"
            onClick={() => {
              made.current = undefined;
              setType(undefined);
            }}
          >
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
          publication={null}
          onSave={async (body, publish) => {
            // When only publishing failed, the app is there already.
            const path = made.current ? `/apps/${made.current}` : '/apps';
            const saved = await callApi(path, made.current ? 'PUT' : 'POST', body, tenant.id);
            const { id } = appDetailSchema.parse(saved);
            made.current = id;
            if (publish) await callApi(`/apps/${id}/publish`, 'POST', undefined, tenant.id);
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
