'use client';

import {
  type BillingStatus,
  billingStatusSchema,
  type CustomerBilling,
  customerBillingSchema,
  type Plan,
  planSchema,
  type Rental,
  type Subscription,
  tenantStatusSchema,
} from '@dsignos/contracts';
import { useParams } from 'next/navigation';
import { useCallback, useRef, useState } from 'react';
import { ApiForm, field } from '../../../../components/api-form';
import { BillingNav } from '../../../../components/billing-nav';
import { BillingProfileForm } from '../../../../components/billing-profile-form';
import { ConfirmButton } from '../../../../components/confirm-button';
import { FeatureChecks, featuresFrom } from '../../../../components/feature-checks';
import { MonthSelect } from '../../../../components/month-select';
import { centsFrom, PriceInput } from '../../../../components/price-input';
import { Loaded, useResource } from '../../../../components/resource';
import { callApi } from '../../../../lib/api';
import {
  count,
  euros,
  mandateText,
  monthLabel,
  periodText,
  STATUS_LABELS,
  storageText,
} from '../../../../lib/labels';

interface Data {
  customer: CustomerBilling;
  plans: Plan[];
  status: BillingStatus;
}

interface PartProps extends Data {
  /** Where the API keeps the agreement with this customer. */
  base: string;
  reload: () => void;
}

export default function AgreementPage() {
  const { tenantId } = useParams<{ tenantId: string }>();
  const base = `/platform/tenants/${tenantId}`;
  const resource = useResource(
    useCallback(async (): Promise<Data> => {
      const [customer, plans, status] = await Promise.all(
        [`${base}/billing`, '/platform/plans', '/platform/billing'].map((path) => callApi(path)),
      );
      return {
        customer: customerBillingSchema.parse(customer),
        plans: planSchema.array().parse(plans),
        status: billingStatusSchema.parse(status),
      };
    }, [base]),
  );
  return (
    <Loaded resource={resource}>
      {(data) => {
        const part = { ...data, base, reload: resource.reload };
        const { tenant, screens, storage, profile } = data.customer;
        return (
          <>
            <h1>{tenant.name}</h1>
            <BillingNav />
            <div className="narrow">
              <dl>
                <dt>Gekoppelde schermen nu</dt>
                <dd>{count(screens)}</dd>
                <dt>Opslag</dt>
                <dd>{storageText(storage)}</dd>
              </dl>
              <p>
                De prijzen zijn zonder btw. Een wijziging voor een maand die al gefactureerd is,
                komt niet meer op die factuur.
              </p>
              <SubscriptionPart {...part} />
              <ExtraFeatures {...part} />
              <Rentals {...part} />
              <Payment {...part} />
              <h2>Factuurgegevens</h2>
              <BillingProfileForm
                profile={profile}
                onSave={async (body) => {
                  await callApi(`${base}/billing-profile`, 'PUT', body);
                  if (!profile) resource.reload();
                }}
              />
              <TenantStatus {...part} />
            </div>
          </>
        );
      }}
    </Loaded>
  );
}

function SubscriptionPart({ customer, plans, status, base, reload }: PartProps) {
  const { subscription } = customer;
  const offered = plans.filter(({ active, id }) => active || id === subscription?.plan.id);
  const [planId, setPlanId] = useState(subscription?.plan.id ?? offered[0]?.id);
  const chosen = plans.find(({ id }) => id === planId);
  const keepsPlan = subscription !== null && chosen?.id === subscription.plan.id;
  return (
    <section>
      <h2>Abonnement</h2>
      <p>{subscription ? subscriptionText(subscription) : 'Deze klant heeft geen abonnement.'}</p>
      {!chosen ? (
        <p>Maak eerst een abonnement aan bij “Abonnementen”.</p>
      ) : (
        <details>
          <summary>{subscription ? 'Abonnement wijzigen' : 'Abonnement geven'}</summary>
          <ApiForm
            done="Abonnement vastgelegd"
            about={chosen.name}
            submitLabel="Abonnement vastleggen"
            onSubmit={async (data) => {
              await callApi(`${base}/subscription`, 'PUT', {
                planId: chosen.id,
                screenPriceCents: centsFrom(data, 'price'),
                firstMonth: field(data, 'firstMonth'),
              });
              reload();
            }}
          >
            <label>
              Abonnement
              <select value={chosen.id} onChange={(event) => setPlanId(event.target.value)}>
                {offered.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Prijs per scherm per maand voor deze klant, in euro
              <PriceInput
                key={chosen.id}
                name="price"
                cents={keepsPlan ? subscription.screenPriceCents : chosen.screenPriceCents}
              />
            </label>
            <label>
              Vanaf
              <MonthSelect name="firstMonth" current={status.currentMonth} from={0} to={12} />
            </label>
          </ApiForm>
        </details>
      )}
      {subscription && (
        <EndForm
          title="Abonnement stoppen"
          currentMonth={status.currentMonth}
          onEnd={async (lastMonth) => {
            await callApi(`${base}/subscription/end`, 'PUT', { lastMonth });
            reload();
          }}
        />
      )}
    </section>
  );
}

/** Without a subscription a customer has everything, so there is nothing to add. */
function ExtraFeatures({
  customer: { tenant, subscription, extraFeatures },
  base,
  reload,
}: PartProps) {
  if (!subscription) return <p>Zonder abonnement kan deze klant alle functies gebruiken.</p>;
  const included = subscription.plan.features;
  return (
    <section>
      <h2>Extra functies</h2>
      <p>
        Dit krijgt de klant bovenop zijn abonnement, meteen na het opslaan. Reken je er iets voor
        aan, voeg dat dan hieronder toe als verhuur.
      </p>
      <ApiForm
        done="Extra functies opgeslagen"
        about={tenant.name}
        submitLabel="Extra functies opslaan"
        onSubmit={async (data) => {
          // What is in the plan has no box, and stays as it was for when the plan changes.
          const hidden = extraFeatures.filter((feature) => included.includes(feature));
          const features = [...hidden, ...featuresFrom(data)];
          await callApi(`${base}/extra-features`, 'PUT', { features });
          reload();
        }}
      >
        <FeatureChecks legend="Niet in het abonnement" chosen={extraFeatures} included={included} />
      </ApiForm>
    </section>
  );
}

const subscriptionText = ({ plan, screenPriceCents, firstMonth, lastMonth }: Subscription) =>
  `${plan.name}, ${euros(screenPriceCents)} per scherm per maand, ${periodText(firstMonth, lastMonth)}.`;

const rentalText = ({ description, quantity, unitPriceCents, ...period }: Rental) =>
  `${count(quantity)} × ${description}, ${euros(unitPriceCents)} per stuk per maand, ${periodText(period.firstMonth, period.lastMonth)}.`;

function Rentals({ customer, status, base, reload }: PartProps) {
  // Stays the same until it worked, so that trying again after an error does not add two.
  const key = useRef<string>(undefined);
  const { currentMonth } = status;
  return (
    <section>
      <h2>Verhuurde hardware</h2>
      {customer.rentals.length === 0 && <p>Deze klant huurt niets.</p>}
      <ul className="cards">
        {customer.rentals.map((rental) => (
          <li key={rental.id}>
            {rentalText(rental)}
            <EndForm
              title={`Huur van ${rental.description} stoppen`}
              currentMonth={currentMonth}
              onEnd={async (lastMonth) => {
                await callApi(`${base}/rentals/${rental.id}/end`, 'PUT', { lastMonth });
                reload();
              }}
            />
          </li>
        ))}
      </ul>
      <details>
        <summary>Verhuur toevoegen</summary>
        <ApiForm
          done="Verhuur vastgelegd"
          about={(data) => field(data, 'description')}
          submitLabel="Verhuur vastleggen"
          onSubmit={async (data) => {
            key.current ??= crypto.randomUUID();
            const rental = {
              description: field(data, 'description'),
              quantity: Number(field(data, 'quantity')),
              unitPriceCents: centsFrom(data, 'price'),
              firstMonth: field(data, 'firstMonth'),
            };
            await callApi(`${base}/rentals`, 'POST', rental, undefined, key.current);
            key.current = undefined;
            reload();
          }}
        >
          <label>
            Wat
            <input name="description" placeholder="scherm 43 inch" maxLength={120} required />
            <small>Staat op de factuur, na “Huur”.</small>
          </label>
          <label>
            Aantal
            <input name="quantity" type="number" min={1} max={10_000} defaultValue={1} required />
          </label>
          <label>
            Prijs per stuk per maand, in euro zonder btw
            <PriceInput name="price" />
          </label>
          <label>
            Vanaf
            <MonthSelect name="firstMonth" current={currentMonth} from={0} to={12} />
          </label>
        </ApiForm>
      </details>
    </section>
  );
}

interface EndFormProps {
  title: string;
  currentMonth: string;
  onEnd: (lastMonth: string) => Promise<void>;
}

function EndForm({ title, currentMonth, onEnd }: EndFormProps) {
  return (
    <details>
      <summary>{title}</summary>
      <ApiForm
        done="Laatste maand vastgelegd"
        about={(data) => monthLabel(field(data, 'lastMonth'))}
        submitLabel="Vastleggen"
        errors={{ 404: 'Dit contract begint pas na die maand.' }}
        onSubmit={(data) => onEnd(field(data, 'lastMonth'))}
      >
        <label>
          Laatste maand die nog gefactureerd wordt
          <MonthSelect name="lastMonth" current={currentMonth} from={-1} to={24} />
        </label>
        <small>Kies {monthLabel(currentMonth)} om aan het einde van deze maand te stoppen.</small>
      </ApiForm>
    </details>
  );
}

function Payment({ customer, base, reload }: PartProps) {
  const { collection, remindersPaused, profile } = customer;
  const { mandate } = collection;
  return (
    <section>
      <h2>Betalen en herinneringen</h2>
      <p>
        {mandate?.status === 'active'
          ? `Facturen worden automatisch geïnd van de ${mandateText(mandate)}.`
          : mandate
            ? 'De klant is automatisch betalen aan het instellen, maar heeft de eerste betaling nog niet gedaan.'
            : 'De klant betaalt elke factuur zelf. Alleen de klant kan automatisch betalen instellen, bij Facturatie.'}
      </p>
      {mandate && (
        <ConfirmButton
          done="Automatisch betalen stopgezet"
          about={customer.tenant.name}
          label="Automatisch betalen stopzetten"
          question="Automatisch betalen stopzetten voor deze klant? Alleen de klant kan het opnieuw instellen."
          confirmLabel="Ja, stopzetten"
          onConfirm={async () => {
            await callApi(`${base}/mandate`, 'DELETE');
            reload();
          }}
        />
      )}
      {profile && (
        <>
          <p>
            {remindersPaused
              ? 'Deze klant krijgt geen herinneringen.'
              : 'Deze klant krijgt herinneringen als die aanstaan bij “Automatisch versturen”.'}
          </p>
          <ConfirmButton
            done={remindersPaused ? 'Herinneringen hervat' : 'Herinneringen gepauzeerd'}
            about={customer.tenant.name}
            harmless
            label={remindersPaused ? 'Herinneringen hervatten' : 'Herinneringen pauzeren'}
            question={
              remindersPaused
                ? 'Weer herinneringen sturen naar deze klant?'
                : 'Geen herinneringen meer sturen naar deze klant, bijvoorbeeld tijdens een afbetaling?'
            }
            confirmLabel={remindersPaused ? 'Ja, hervatten' : 'Ja, pauzeren'}
            onConfirm={async () => {
              await callApi(`${base}/reminders`, 'PUT', { paused: !remindersPaused });
              reload();
            }}
          />
        </>
      )}
    </section>
  );
}

function TenantStatus({ customer, base, reload }: PartProps) {
  const { tenant } = customer;
  return (
    <section>
      <h2>Toegang</h2>
      <p>
        Status: <strong>{STATUS_LABELS[tenant.status]}</strong>
      </p>
      <details>
        <summary>Status wijzigen</summary>
        <ApiForm
          done="Status vastgelegd"
          about={tenant.name}
          submitLabel="Status vastleggen"
          onSubmit={async (data) => {
            const body = { status: field(data, 'status'), reason: field(data, 'reason') };
            await callApi(`${base}/status`, 'PUT', body);
            reload();
          }}
        >
          <p>
            Bij opgeschort of afgesloten kan de klant niet meer inloggen. De schermen spelen af wat
            ze al hebben en krijgen niets nieuws. Er wordt niets verwijderd, en contracten lopen
            door tot je ze stopt.
          </p>
          <label>
            Nieuwe status
            <select name="status" defaultValue={tenant.status}>
              {tenantStatusSchema.options.map((one) => (
                <option key={one} value={one}>
                  {STATUS_LABELS[one]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Reden
            <input name="reason" minLength={5} maxLength={500} required />
            <small>De klant kan dit lezen in het auditlog.</small>
          </label>
        </ApiForm>
      </details>
    </section>
  );
}
