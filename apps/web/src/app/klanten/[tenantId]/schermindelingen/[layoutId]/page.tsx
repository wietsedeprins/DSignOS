'use client';

import { type LayoutDetail, layoutDetailSchema, layoutSchema } from '@dsignos/contracts';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { ApiForm, field } from '../../../../../components/api-form';
import { useBrand } from '../../../../../components/brand';
import { ConfirmButton } from '../../../../../components/confirm-button';
import { LayoutPreview } from '../../../../../components/layout-canvas';
import { draftKey, LayoutEditor } from '../../../../../components/layout-editor';
import { Loaded, useResource } from '../../../../../components/resource';
import { useTenant } from '../../../../../components/tenant';
import { UsedIn } from '../../../../../components/used-in';
import { callApi } from '../../../../../lib/api';
import { sizeText } from '../../../../../lib/layouts';

export default function LayoutPage() {
  const { layoutId } = useParams<{ layoutId: string }>();
  return <LayoutScreen key={layoutId} layoutId={layoutId} />;
}

function LayoutScreen({ layoutId }: { layoutId: string }) {
  const { tenant, can } = useTenant();
  const path = `/layouts/${encodeURIComponent(layoutId)}`;
  const brand = useBrand();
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
        {(layout) => {
          const manages = can(layout.isTemplate ? 'design:manage' : 'content:manage');
          return (
            <>
              <h1>{layout.name}</h1>
              <p>
                {layout.isTemplate && 'Sjabloon, '}
                {sizeText(layout)}
              </p>
              {manages ? (
                <Loaded resource={brand}>
                  {(style) => (
                    <LayoutEditor
                      brand={style}
                      // After saving, start again from what the API holds. Only a new name changes nothing.
                      key={draftKey(layout)}
                      layout={layout}
                      path={path}
                      onChange={resource.reload}
                    />
                  )}
                </Loaded>
              ) : (
                <LayoutPreview {...layout} />
              )}
              <div className="narrow">
                <UsedIn usage={layout.usedIn} />
                {can('content:manage') && <Copies layout={layout} path={path} list={list} />}
                {manages && (
                  <Manage layout={layout} path={path} list={list} onChange={resource.reload} />
                )}
              </div>
            </>
          );
        }}
      </Loaded>
    </>
  );
}

/** A copy of the draft: to use a template, to make one, or just to begin from. */
function Copies({ layout, path, list }: Omit<ManageProps, 'onChange'>) {
  const { tenant, can } = useTenant();
  const router = useRouter();
  const copy = async (name: string, isTemplate: boolean) => {
    const answer = await callApi(`${path}/copy`, 'POST', { name, isTemplate }, tenant.id);
    router.push(`${list}/${layoutSchema.parse(answer).id}`);
  };
  return (
    <>
      <h2>{layout.isTemplate ? 'Gebruiken' : 'Kopiëren'}</h2>
      <p>
        {layout.isTemplate
          ? 'Een nieuwe schermindeling begint zoals dit sjabloon nu is opgeslagen. Latere wijzigingen in het sjabloon veranderen ze niet meer.'
          : 'De kopie bevat wat je het laatst hebt opgeslagen.'}
      </p>
      <ApiForm
        done={layout.isTemplate ? 'Schermindeling gemaakt' : 'Kopie gemaakt'}
        about={(data) => field(data, 'copyName')}
        submitLabel={layout.isTemplate ? 'Schermindeling maken' : 'Kopie maken'}
        onSubmit={async (data) => copy(field(data, 'copyName'), field(data, 'isTemplate') === 'on')}
      >
        <label>
          Naam van de {layout.isTemplate ? 'schermindeling' : 'kopie'}
          <input
            name="copyName"
            defaultValue={layout.isTemplate ? '' : `${layout.name.slice(0, 112)} (kopie)`}
            maxLength={120}
            required
          />
        </label>
        {can('design:manage') && !layout.isTemplate && (
          <label className="check">
            <input type="checkbox" name="isTemplate" />
            Bewaren als sjabloon, om schermindelingen mee te maken
          </label>
        )}
      </ApiForm>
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
        done="Naam opgeslagen"
        about={(data) => field(data, 'name')}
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
        done={layout.isTemplate ? 'Sjabloon verwijderd' : 'Schermindeling verwijderd'}
        about={layout.name}
        label={layout.isTemplate ? 'Sjabloon verwijderen' : 'Schermindeling verwijderen'}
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
