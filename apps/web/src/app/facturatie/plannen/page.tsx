'use client';

import { type Plan, planSchema } from '@dsignos/contracts';
import { useRef, useState } from 'react';
import { ApiForm, field } from '../../../components/api-form';
import { BillingNav } from '../../../components/billing-nav';
import { FeatureChecks, featuresFrom } from '../../../components/feature-checks';
import { centsFrom, PriceInput } from '../../../components/price-input';
import { Loaded, useResource } from '../../../components/resource';
import { callApi } from '../../../lib/api';
import { count, euros, FEATURE_LABELS } from '../../../lib/labels';

const loadPlans = async () => planSchema.array().parse(await callApi('/platform/plans'));

const TAKEN = { 409: 'Er is al een abonnement met deze naam.' };

const bodyFrom = (data: FormData) => ({
  name: field(data, 'name'),
  screenPriceCents: centsFrom(data, 'price'),
  storageGb: Number(field(data, 'storageGb')),
  features: featuresFrom(data),
  aiRequests: Number(field(data, 'aiRequests')),
});

export default function PlansPage() {
  const plans = useResource(loadPlans);
  return (
    <>
      <h1>Facturatie</h1>
      <BillingNav />
      <p>
        Een abonnement bepaalt de prijs per scherm, hoeveel media een klant mag bewaren en welke
        functies hij krijgt. Alle prijzen zijn zonder btw. Klanten houden de prijs die met hen is
        afgesproken, maar andere functies gelden meteen voor iedereen met dat abonnement.
      </p>
      <Loaded resource={plans}>
        {(all) => (
          <>
            {all.length === 0 && <p>Er zijn nog geen abonnementen.</p>}
            <ul className="cards">
              {all.map((plan) => (
                <li key={plan.id}>
                  <PlanCard plan={plan} onChanged={plans.reload} />
                </li>
              ))}
            </ul>
          </>
        )}
      </Loaded>
      <NewPlan onAdded={plans.reload} />
    </>
  );
}

function PlanCard({ plan, onChanged }: { plan: Plan; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  return (
    <>
      <div className="heading">
        <h2>{plan.name}</h2>
        <button type="button" className="secondary" onClick={() => setEditing(!editing)}>
          {editing ? 'Sluiten' : 'Wijzigen'}
        </button>
      </div>
      <p>
        {euros(plan.screenPriceCents)} per scherm per maand, {count(plan.storageGb)} GB opslag,{' '}
        {count(plan.aiRequests)} AI-aanvragen per maand
        {!plan.active && ', wordt niet meer aangeboden'}
      </p>
      <p>
        {plan.features.length === 0
          ? 'Alleen de basis.'
          : `Met ${plan.features.map((feature) => FEATURE_LABELS[feature]).join('; ')}.`}
      </p>
      {editing && (
        <div className="narrow">
          <ApiForm
            done="Abonnement opgeslagen"
            about={(data) => field(data, 'name')}
            submitLabel="Wijzigingen opslaan"
            errors={TAKEN}
            onSubmit={async (data) => {
              const body = { ...bodyFrom(data), active: data.has('active') };
              await callApi(`/platform/plans/${plan.id}`, 'PATCH', body);
              setEditing(false);
              onChanged();
            }}
          >
            <PlanFields plan={plan} />
            <label className="check">
              <input name="active" type="checkbox" defaultChecked={plan.active} />
              Aanbieden aan nieuwe klanten
            </label>
          </ApiForm>
        </div>
      )}
    </>
  );
}

function NewPlan({ onAdded }: { onAdded: () => void }) {
  // Stays the same until it worked, so that trying again after an error does not add two.
  const key = useRef<string>(undefined);
  const [version, setVersion] = useState(0);
  return (
    <section className="narrow">
      <h2>Abonnement toevoegen</h2>
      <ApiForm
        done="Abonnement toegevoegd"
        about={(data) => field(data, 'name')}
        key={version}
        submitLabel="Abonnement toevoegen"
        errors={TAKEN}
        onSubmit={async (data) => {
          key.current ??= crypto.randomUUID();
          await callApi('/platform/plans', 'POST', bodyFrom(data), undefined, key.current);
          key.current = undefined;
          setVersion(version + 1);
          onAdded();
        }}
      >
        <PlanFields />
      </ApiForm>
    </section>
  );
}

function PlanFields({ plan }: { plan?: Plan }) {
  return (
    <>
      <label>
        Naam
        <input name="name" defaultValue={plan?.name} maxLength={120} required />
        <small>Staat op de factuur, na “DSignOS”.</small>
      </label>
      <label>
        Prijs per scherm per maand, in euro zonder btw
        <PriceInput name="price" cents={plan?.screenPriceCents} />
      </label>
      <label>
        Opslag voor media, in GB
        <input
          name="storageGb"
          type="number"
          min={1}
          max={10_000}
          defaultValue={plan?.storageGb ?? 50}
          required
        />
      </label>
      <label>
        AI-aanvragen per klant per maand
        <input
          name="aiRequests"
          type="number"
          min={0}
          max={100_000}
          defaultValue={plan?.aiRequests ?? 50}
          required
        />
        <small>Met 0 ziet de klant geen hulp van AI.</small>
      </label>
      <FeatureChecks legend="Bovenop de basis" chosen={plan?.features ?? []} />
    </>
  );
}
