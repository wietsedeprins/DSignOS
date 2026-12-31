'use client';

import { type Advertiser, advertiserSchema, pageSchema } from '@dsignos/contracts';
import { useCallback, useState } from 'react';
import { AdsNav } from '../../../../../components/ads-nav';
import { ApiForm, field } from '../../../../../components/api-form';
import { ConfirmButton } from '../../../../../components/confirm-button';
import { Loaded, useResource } from '../../../../../components/resource';
import { useTenant } from '../../../../../components/tenant';
import { callApi, fetchAll } from '../../../../../lib/api';
import { ADVERTISER_STATUS_LABELS, byName } from '../../../../../lib/labels';

const advertiserPages = pageSchema(advertiserSchema);
const TAKEN = { 409: 'Er is al een adverteerder met deze naam.' };

export default function AdvertisersPage() {
  const { tenant, can, has } = useTenant();
  const [added, setAdded] = useState(0);
  const advertisers = useResource(
    useCallback(() => fetchAll('/advertisers', advertiserPages, tenant.id), [tenant.id]),
  );
  return (
    <>
      <h1>Adverteerders</h1>
      <AdsNav />
      <Loaded resource={advertisers}>
        {(all) =>
          all.length === 0 ? (
            <p>Er zijn nog geen adverteerders.</p>
          ) : (
            <ul className="cards" aria-label="Adverteerders">
              {byName(all, ({ name }) => name).map((advertiser) => (
                <Card
                  key={JSON.stringify(advertiser)}
                  advertiser={advertiser}
                  onChange={advertisers.reload}
                />
              ))}
            </ul>
          )
        }
      </Loaded>
      {can('ads:manage') && has('ads') && (
        <section className="narrow">
          <h2>Adverteerder toevoegen</h2>
          {!can('ads:approve') && (
            <p>Een eigenaar of beheerder moet de adverteerder daarna nog goedkeuren.</p>
          )}
          <ApiForm
            done="Adverteerder toegevoegd"
            about={(data) => field(data, 'name')}
            key={added}
            submitLabel="Adverteerder toevoegen"
            errors={TAKEN}
            onSubmit={async (data) => {
              await callApi('/advertisers', 'POST', toInput(data), tenant.id);
              setAdded((value) => value + 1);
              advertisers.reload();
            }}
          >
            <Fields />
          </ApiForm>
        </section>
      )}
    </>
  );
}

const toInput = (data: FormData) => ({
  name: field(data, 'name'),
  vatNumber: field(data, 'vatNumber').trim() || null,
  contactEmail: field(data, 'contactEmail').trim() || null,
});

function Fields({ advertiser }: { advertiser?: Advertiser }) {
  return (
    <>
      <label>
        Naam
        <input name="name" defaultValue={advertiser?.name} maxLength={120} required />
      </label>
      <label>
        Btw-nummer (mag leeg blijven)
        <input name="vatNumber" defaultValue={advertiser?.vatNumber ?? ''} maxLength={30} />
      </label>
      <label>
        E-mailadres (mag leeg blijven)
        <input
          name="contactEmail"
          type="email"
          defaultValue={advertiser?.contactEmail ?? ''}
          maxLength={254}
        />
        <small>Voor je eigen administratie. DSignOS stuurt er niets naartoe.</small>
      </label>
    </>
  );
}

function Card({ advertiser, onChange }: { advertiser: Advertiser; onChange: () => void }) {
  const { tenant, can } = useTenant();
  const { name, status, campaignCount } = advertiser;
  const path = `/advertisers/${advertiser.id}`;
  const judge = async (next: 'approved' | 'blocked') => {
    await callApi(`${path}/status`, 'PUT', { status: next }, tenant.id);
    onChange();
  };
  return (
    <li>
      <div className="heading">
        <h2>{name}</h2>
        <span className={status === 'approved' ? undefined : 'problem'}>
          {ADVERTISER_STATUS_LABELS[status]}
        </span>
      </div>
      <p>
        {[
          advertiser.vatNumber,
          advertiser.contactEmail,
          `${campaignCount} ${campaignCount === 1 ? 'campagne' : 'campagnes'}`,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
      {can('ads:manage') && (
        <>
          <div className="actions">
            {can('ads:approve') && status !== 'approved' && (
              <ConfirmButton
                done="Adverteerder goedgekeurd"
                about={name}
                harmless
                label="Goedkeuren"
                question={`${name} goedkeuren? Goedgekeurde campagnes van ${name} kunnen dan spelen.`}
                confirmLabel="Ja, goedkeuren"
                onConfirm={() => judge('approved')}
              />
            )}
            {can('ads:approve') && status !== 'blocked' && (
              <ConfirmButton
                done="Adverteerder geblokkeerd"
                about={name}
                label="Blokkeren"
                question={`${name} blokkeren? Alle reclame van ${name} stopt.`}
                confirmLabel="Ja, blokkeren"
                onConfirm={() => judge('blocked')}
              />
            )}
            {campaignCount === 0 && (
              <ConfirmButton
                done="Adverteerder verwijderd"
                about={name}
                label="Verwijderen"
                question={`${name} definitief verwijderen?`}
                confirmLabel="Ja, verwijderen"
                errors={{ 409: 'Deze adverteerder heeft nog campagnes.' }}
                onConfirm={async () => {
                  await callApi(path, 'DELETE', undefined, tenant.id);
                  onChange();
                }}
              />
            )}
          </div>
          <details>
            <summary>Gegevens wijzigen</summary>
            <ApiForm
              done="Adverteerder opgeslagen"
              about={(data) => field(data, 'name')}
              submitLabel="Opslaan"
              errors={TAKEN}
              onSubmit={async (data) => {
                await callApi(path, 'PATCH', toInput(data), tenant.id);
                onChange();
              }}
            >
              <Fields advertiser={advertiser} />
            </ApiForm>
          </details>
        </>
      )}
    </li>
  );
}
