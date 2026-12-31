'use client';

import {
  type Advertiser,
  advertiserSchema,
  campaignDetailSchema,
  campaignSchema,
  pageSchema,
} from '@dsignos/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { AdsNav } from '../../../../components/ads-nav';
import { ApiForm, field } from '../../../../components/api-form';
import { Loaded, useResource } from '../../../../components/resource';
import { useTenant } from '../../../../components/tenant';
import { callApi, fetchAll } from '../../../../lib/api';
import {
  ADVERTISER_STATUS_LABELS,
  byName,
  CAMPAIGN_PHASE_LABELS,
  count,
  localDate,
} from '../../../../lib/labels';

const campaignPages = pageSchema(campaignSchema);
const advertiserPages = pageSchema(advertiserSchema);

export default function CampaignsPage() {
  const { tenant, can, has } = useTenant();
  const base = `/klanten/${tenant.id}/reclame`;
  const resource = useResource(
    useCallback(
      () =>
        Promise.all([
          fetchAll('/ad-campaigns', campaignPages, tenant.id),
          fetchAll('/advertisers', advertiserPages, tenant.id),
        ]),
      [tenant.id],
    ),
  );
  return (
    <>
      <h1>Reclame</h1>
      <AdsNav />
      <Loaded resource={resource}>
        {([campaigns, advertisers]) => (
          <>
            {campaigns.length === 0 ? (
              <p>Er zijn nog geen campagnes.</p>
            ) : (
              <div className="scroll">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Campagne</th>
                      <th scope="col">Adverteerder</th>
                      <th scope="col">Status</th>
                      <th scope="col">Periode</th>
                      <th scope="col">Geverifieerde weergaven</th>
                    </tr>
                  </thead>
                  <tbody>
                    {byName(campaigns, ({ name }) => name).map((campaign) => {
                      const { id, name, advertiser, phase, firstDate, lastDate } = campaign;
                      const { bookedPlays, plays } = campaign;
                      return (
                        <tr key={id}>
                          <td>
                            <Link href={`${base}/${id}`}>{name}</Link>
                          </td>
                          <td>
                            {advertiser.name}
                            {advertiser.status !== 'approved' && (
                              <small className="problem">
                                {ADVERTISER_STATUS_LABELS[advertiser.status]}
                              </small>
                            )}
                          </td>
                          <td>{CAMPAIGN_PHASE_LABELS[phase]}</td>
                          <td>
                            {firstDate && lastDate
                              ? `${localDate(firstDate)} tot en met ${localDate(lastDate)}`
                              : 'Nog niets geboekt'}
                          </td>
                          <td>
                            {bookedPlays === null
                              ? count(plays)
                              : `${count(plays)} van ${count(bookedPlays)}`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {can('ads:manage') && has('ads') && (
              <NewCampaign advertisers={advertisers} base={base} />
            )}
          </>
        )}
      </Loaded>
    </>
  );
}

function NewCampaign({ advertisers, base }: { advertisers: Advertiser[]; base: string }) {
  const { tenant } = useTenant();
  const router = useRouter();
  return (
    <section className="narrow">
      <h2>Campagne maken</h2>
      {advertisers.length === 0 ? (
        <p>
          <Link href={`${base}/adverteerders`}>Voeg eerst een adverteerder toe.</Link> Dat kan ook
          je eigen zaak zijn.
        </p>
      ) : (
        <ApiForm
          done="Campagne gemaakt"
          about={(data) => field(data, 'name')}
          submitLabel="Campagne maken"
          onSubmit={async (data) => {
            const reference = field(data, 'reference').trim();
            const body = {
              ...{ name: field(data, 'name'), advertiserId: field(data, 'advertiserId') },
              reference: reference || null,
            };
            const answer = await callApi('/ad-campaigns', 'POST', body, tenant.id);
            router.push(`${base}/${campaignDetailSchema.parse(answer).id}`);
          }}
        >
          <label>
            Naam
            <input name="name" maxLength={120} required />
          </label>
          <label>
            Adverteerder
            <select name="advertiserId" required defaultValue="">
              <option value="" disabled>
                Kies een adverteerder
              </option>
              {byName(advertisers, ({ name }) => name).map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Referentie (mag leeg blijven)
            <input name="reference" maxLength={120} />
            <small>Bijvoorbeeld het nummer van de bestelbon. Staat ook in het rapport.</small>
          </label>
        </ApiForm>
      )}
    </section>
  );
}
