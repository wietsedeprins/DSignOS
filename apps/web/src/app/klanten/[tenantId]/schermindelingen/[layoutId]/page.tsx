'use client';

import { type LayoutDetail, layoutDetailSchema } from '@dsignos/contracts';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { ApiForm, field } from '../../../../../components/api-form';
import { ConfirmButton } from '../../../../../components/confirm-button';
import { LayoutPreview } from '../../../../../components/layout-canvas';
import { draftKey, LayoutEditor } from '../../../../../components/layout-editor';
import { Loaded, useResource } from '../../../../../components/resource';
import { useTenant } from '../../../../../components/tenant';
import { UsedIn } from '../../../../../components/used-in';
import { callApi } from '../../../../../lib/api';

export default function LayoutPage() {
  const { layoutId } = useParams<{ layoutId: string }>();
  return <LayoutScreen key={layoutId} layoutId={layoutId} />;
}

function LayoutScreen({ layoutId }: { layoutId: string }) {
  const { tenant, can } = useTenant();
  const path = `/layouts/${encodeURIComponent(layoutId)}`;
  const list = `/klanten/${tenant.id}/schermindelingen`;
  const resource = useResource(
    useCallback(
      async () => layoutDetailSchema.parse(await callApi(path, 'GET', undefined, tenant.id)),
      [path, tenant.id],
    ),
  );
  return (
    <>
      <p>
        <Link href={list}>Terug naar schermindelingen</Link>
      </p>
      {/* 400: the address of this page does not hold a valid id. */}
      <Loaded resource={resource} errors={{ 400: 'Deze schermindeling bestaat niet.' }}>
        {(layout) => (
          <>
            <h1>{layout.name}</h1>
            {can('content:manage') ? (
              <LayoutEditor
                // After saving, start again from what the API holds. Only a new name changes nothing.
                key={draftKey(layout)}
                layout={layout}
                path={path}
                onChange={resource.reload}
              />
            ) : (
              <LayoutPreview {...layout} screen={layout.orientation} />
            )}
            <div className="narrow">
              <UsedIn usage={layout.usedIn} />
              {can('content:manage') && (
                <Manage layout={layout} path={path} list={list} onChange={resource.reload} />
              )}
            </div>
          </>
        )}
      </Loaded>
    </>
  );
}

interface ManageProps {
  layout: LayoutDetail;
  path: string;
  list: string;
  onChange: () => void;
}

function Manage({ layout, path, list, onChange }: ManageProps) {
  const { tenant } = useTenant();
  const router = useRouter();
  return (
    <>
      <h2>Gegevens</h2>
      <ApiForm
        submitLabel="Naam opslaan"
        onSubmit={async (data) => {
          await callApi(path, 'PATCH', { name: field(data, 'name') }, tenant.id);
          onChange();
        }}
      >
        <label>
          Naam
          <input name="name" defaultValue={layout.name} maxLength={120} required />
        </label>
      </ApiForm>
      <hr />
      <ConfirmButton
        label="Schermindeling verwijderen"
        question={`${layout.name} definitief verwijderen? Media en afspeellijsten blijven bestaan.`}
        confirmLabel="Ja, verwijderen"
        errors={{ 409: 'Deze schermindeling wordt nog gebruikt. Haal ze eerst daar weg.' }}
        onConfirm={async () => {
          await callApi(path, 'DELETE', undefined, tenant.id);
          router.push(list);
        }}
      />
    </>
  );
}
