'use client';

import {
  type CampaignDetail,
  campaignDetailSchema,
  type CampaignStep,
  type CampaignWarning,
} from '@dsignos/contracts';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { ApiForm, field } from '../../../../../components/api-form';
import { CampaignBookings } from '../../../../../components/campaign-bookings';
import { CampaignCreatives } from '../../../../../components/campaign-creatives';
import { ConfirmButton } from '../../../../../components/confirm-button';
import { NotInPlan } from '../../../../../components/not-in-plan';
import { RejectButton } from '../../../../../components/reject-button';
import { Loaded, useResource } from '../../../../../components/resource';
import { useTenant } from '../../../../../components/tenant';
import { callApi } from '../../../../../lib/api';
import { CAMPAIGN_PHASE_LABELS, campaignWarningText, count } from '../../../../../lib/labels';

export default function CampaignPage() {
  const { campaignId } = useParams<{ campaignId: string }>();
  return <CampaignScreen key={campaignId} campaignId={campaignId} />;
}

function CampaignScreen({ campaignId }: { campaignId: string }) {
  const { tenant, can, has } = useTenant();
  const router = useRouter();
  const path = `/ad-campaigns/${encodeURIComponent(campaignId)}`;
  const list = `/klanten/${tenant.id}/reclame`;
  const resource = useResource(
    useCallback(
      async () => campaignDetailSchema.parse(await callApi(path, 'GET', undefined, tenant.id)),
      [path, tenant.id],
    ),
  );
  return (
    <>
      <p>
        <Link href={list}>Terug naar campagnes</Link>
      </p>
      {/* 400: the address of this page does not hold a valid id. */}
      <Loaded resource={resource} errors={{ 400: 'Deze campagne bestaat niet.' }}>
        {(campaign) => {
          const { name, reference, advertiser, plays, status } = campaign;
          const parts = { campaign, path, onChange: resource.reload };
          return (
            <>
              <h1>{name}</h1>
              <p>
                {advertiser.name}
                {reference && ` · ${reference}`}
                {plays > 0 && (
                  <>
                    {' · '}
                    <Link href={`${list}/rapport?campagne=${campaign.id}`}>
                      {count(plays)} geverifieerde weergaven
                    </Link>
                  </>
                )}
              </p>
              <NotInPlan feature="ads" />
              <Status {...parts} />
              <Warnings warnings={campaign.warnings} />
              <CampaignCreatives {...parts} />
              <CampaignBookings {...parts} />
              {can('ads:manage') && (
                <div className="narrow">
                  {has('ads') && (
                    <>
                      <h2>Gegevens</h2>
                      <ApiForm
                        done="Gegevens opgeslagen"
                        about={(data) => field(data, 'name')}
                        submitLabel="Gegevens opslaan"
                        onSubmit={async (data) => {
                          const body = {
                            name: field(data, 'name'),
                            reference: field(data, 'reference').trim() || null,
                          };
                          await callApi(path, 'PATCH', body, tenant.id);
                          resource.reload();
                        }}
                      >
                        <label>
                          Naam
                          <input name="name" defaultValue={name} maxLength={120} required />
                        </label>
                        <label>
                          Referentie (mag leeg blijven)
                          <input name="reference" defaultValue={reference ?? ''} maxLength={120} />
                        </label>
                      </ApiForm>
                    </>
                  )}
                  {status !== 'approved' && plays === 0 && (
                    <>
                      <hr />
                      <ConfirmButton
                        done="Campagne verwijderd"
                        about={name}
                        label="Campagne verwijderen"
                        question={`${name} definitief verwijderen? De media blijft bestaan.`}
                        confirmLabel="Ja, verwijderen"
                        errors={{
                          409: 'Van deze campagne is al iets afgespeeld, dus ze blijft voor het rapport.',
                        }}
                        onConfirm={async () => {
                          await callApi(path, 'DELETE', undefined, tenant.id);
                          router.push(list);
                        }}
                      />
                    </>
                  )}
                </div>
              )}
            </>
          );
        }}
      </Loaded>
    </>
  );
}

interface StatusProps {
  campaign: CampaignDetail;
  path: string;
  onChange: () => void;
}

const INCOMPLETE = { 409: 'Voeg eerst een afbeelding of video toe, en een boeking.' };

function Status({ campaign, path, onChange }: StatusProps) {
  const { tenant, can } = useTenant();
  const { status, phase, rejectionReason } = campaign;
  const take = async (step: CampaignStep) => {
    await callApi(`${path}/steps`, 'POST', step, tenant.id);
    onChange();
  };
  const isOpen = status === 'draft' || status === 'submitted' || status === 'rejected';
  return (
    <div className="publish still">
      <p>
        <strong>Status: {CAMPAIGN_PHASE_LABELS[phase]}</strong>
        {rejectionReason && ` (${rejectionReason})`}
        {isOpen && '. Er speelt nog niets.'}
      </p>
      <div className="actions">
        {can('ads:approve') && isOpen && (
          <ConfirmButton
            done="Campagne goedgekeurd"
            about={campaign.name}
            harmless
            label="Campagne goedkeuren"
            question="Deze campagne goedkeuren? Goedgekeurde afbeeldingen en video’s spelen dan op de geboekte tijden."
            confirmLabel="Ja, goedkeuren"
            errors={INCOMPLETE}
            onConfirm={() => take({ step: 'approve' })}
          />
        )}
        {can('ads:manage') &&
          !can('ads:approve') &&
          (status === 'draft' || status === 'rejected') && (
            <ConfirmButton
              done="Campagne ingediend"
              about={campaign.name}
              harmless
              label="Indienen ter goedkeuring"
              question="Indienen? Een eigenaar of beheerder moet de campagne dan goedkeuren."
              confirmLabel="Ja, indienen"
              errors={INCOMPLETE}
              onConfirm={() => take({ step: 'submit' })}
            />
          )}
        {can('ads:approve') && status === 'submitted' && (
          <RejectButton
            done="Campagne afgewezen"
            about={campaign.name}
            onReject={(reason) => take({ step: 'reject', reason })}
          />
        )}
        {can('ads:manage') && status === 'approved' && phase !== 'completed' && (
          <ConfirmButton
            done="Campagne gepauzeerd"
            about={campaign.name}
            label="Pauzeren"
            question="Deze campagne pauzeren? Schermen met internet stoppen binnen een minuut."
            confirmLabel="Ja, pauzeren"
            onConfirm={() => take({ step: 'pause' })}
          />
        )}
        {can('ads:manage') && status === 'paused' && (
          <ConfirmButton
            done="Campagne hervat"
            about={campaign.name}
            harmless
            label="Hervatten"
            question="Deze campagne hervatten?"
            confirmLabel="Ja, hervatten"
            onConfirm={() => take({ step: 'resume' })}
          />
        )}
      </div>
    </div>
  );
}

function Warnings({ warnings }: { warnings: CampaignWarning[] }) {
  if (warnings.length === 0) return null;
  return (
    <div className="banner" role="status">
      <ul>
        {warnings.map((warning) => (
          <li key={JSON.stringify(warning)}>{campaignWarningText(warning)}</li>
        ))}
      </ul>
    </div>
  );
}
