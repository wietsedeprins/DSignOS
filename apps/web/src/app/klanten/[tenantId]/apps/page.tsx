'use client';

import { appSchema, isDrawn, pageSchema } from '@dsignos/contracts';
import Link from 'next/link';
import { useCallback } from 'react';
import { AppView } from '../../../../components/app-view';
import { Loaded, useResource } from '../../../../components/resource';
import { useTenant } from '../../../../components/tenant';
import { fetchAll } from '../../../../lib/api';
import { APP_LABELS, byName, publicationText } from '../../../../lib/labels';

const appPages = pageSchema(appSchema);

export default function AppsPage() {
  const { tenant, can } = useTenant();
  const base = `/klanten/${tenant.id}/apps`;
  const apps = useResource(useCallback(() => fetchAll('/apps', appPages, tenant.id), [tenant.id]));
  return (
    <>
      <div className="heading">
        <h1>Apps</h1>
        {can('content:manage') && (
          <Link className="button" href={`${base}/nieuw`}>
            App maken
          </Link>
        )}
      </div>
      <p>
        Een klok, het weer, een webpagina, live beeld, muziek en meer. Zet een app in een
        afspeellijst of in een zone van een schermindeling, of kies ze daar als achtergrondmuziek.
      </p>
      <Loaded resource={apps}>
        {(all) =>
          all.length === 0 ? (
            <p>Er zijn nog geen apps.</p>
          ) : (
            <ul className="media" aria-label="Apps">
              {byName(all, ({ name }) => name).map(
                ({ id, name, app, feed, published, hasChanges }) => (
                  <li key={id}>
                    <Link href={`${base}/${id}`}>
                      <span className="thumbnail app-thumbnail">
                        <AppView app={app} feed={feed} empty="Nog geen gegevens" />
                      </span>
                      <span className="file">{name}</span>
                      <small className={feed?.problem ? 'problem' : undefined}>
                        {APP_LABELS[app.type]}
                        {hasChanges && `, ${publicationText({ published, hasChanges })}`}
                        {feed?.problem &&
                          (feed.data || isDrawn(app)
                            ? ', ophalen lukt niet'
                            : ', adres werkt niet')}
                      </small>
                    </Link>
                  </li>
                ),
              )}
            </ul>
          )
        }
      </Loaded>
    </>
  );
}
