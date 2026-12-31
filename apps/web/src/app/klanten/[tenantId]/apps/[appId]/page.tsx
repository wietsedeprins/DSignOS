'use client';

import { appDetailSchema, type AppType, featureOfApp } from '@dsignos/contracts';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { AppForm } from '../../../../../components/app-form';
import { AppView } from '../../../../../components/app-view';
import { ConfirmButton } from '../../../../../components/confirm-button';
import { NotInPlan } from '../../../../../components/not-in-plan';
import { Loaded, useResource } from '../../../../../components/resource';
import { useTenant } from '../../../../../components/tenant';
import { UsedIn } from '../../../../../components/used-in';
import { callApi } from '../../../../../lib/api';
import { draftOf } from '../../../../../lib/app-forms';
import { APP_LABELS, dateTime } from '../../../../../lib/labels';

const FETCHING_POLL_MS = 2_000;

export default function AppPage() {
  const { appId } = useParams<{ appId: string }>();
  return <AppScreen key={appId} appId={appId} />;
}

function AppScreen({ appId }: { appId: string }) {
  const { tenant, can, has, support } = useTenant();
  const mayChange = (type: AppType) => {
    const feature = featureOfApp(type);
    return can('content:manage') && (feature === null || has(feature));
  };
  const router = useRouter();
  const path = `/apps/${encodeURIComponent(appId)}`;
  const list = `/klanten/${tenant.id}/apps`;
  const resource = useResource(
    useCallback(
      async () => appDetailSchema.parse(await callApi(path, 'GET', undefined, tenant.id)),
      [path, tenant.id],
    ),
    {
      // In support mode every request ends up in the audit log of the customer, so do not repeat it.
      pollMs: ({ feed }) =>
        !support && feed && !feed.fetchedAt && !feed.problem ? FETCHING_POLL_MS : undefined,
    },
  );
  return (
    <>
      <p>
        <Link href={list}>Terug naar apps</Link>
      </p>
      {/* 400: the address of this page does not hold a valid id. */}
      <Loaded resource={resource} errors={{ 400: 'Deze app bestaat niet.' }}>
        {(detail) => (
          <>
            <h1>{detail.name}</h1>
            <p>
              {APP_LABELS[detail.app.type]}
              {detail.feed?.data &&
                detail.feed.fetchedAt &&
                `, gegevens van ${dateTime(detail.feed.fetchedAt)}`}
            </p>
            <LockedApp type={detail.app.type} />
            {mayChange(detail.app.type) ? (
              <AppForm
                initial={draftOf(detail)}
                feed={detail.feed}
                publication={detail}
                onSave={async (body, publish) => {
                  try {
                    await callApi(path, 'PUT', body, tenant.id);
                    if (publish) await callApi(`${path}/publish`, 'POST', undefined, tenant.id);
                  } finally {
                    // Also when only saving worked.
                    resource.reload();
                  }
                }}
              />
            ) : (
              <div className="screen landscape">
                <AppView app={detail.app} feed={detail.feed} empty="Er is nu niets te tonen." />
              </div>
            )}
            <div className="narrow">
              <UsedIn usage={detail.usedIn} />
              {can('content:manage') && (
                <>
                  <hr />
                  <ConfirmButton
                    done="App verwijderd"
                    about={detail.name}
                    label="App verwijderen"
                    question={`${detail.name} definitief verwijderen?`}
                    confirmLabel="Ja, verwijderen"
                    errors={{
                      409: 'Deze app wordt nog gebruikt. Haal ze eerst overal weg en publiceer opnieuw.',
                    }}
                    onConfirm={async () => {
                      await callApi(path, 'DELETE', undefined, tenant.id);
                      router.push(list);
                    }}
                  />
                </>
              )}
            </div>
          </>
        )}
      </Loaded>
    </>
  );
}

function LockedApp({ type }: { type: AppType }) {
  const feature = featureOfApp(type);
  return feature && <NotInPlan feature={feature} />;
}
