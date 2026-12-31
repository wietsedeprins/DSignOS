'use client';

import {
  type BillingOverview,
  MANDATE_TERMS_VERSION,
  mandateCheckoutSchema,
} from '@dsignos/contracts';
import { useEffect, useRef } from 'react';
import { callApi } from '../lib/api';
import { localDate, mandateText } from '../lib/labels';
import { ApiForm } from './api-form';
import { ConfirmButton } from './confirm-button';
import { useTenant } from './tenant';

interface Props {
  collection: BillingOverview['collection'];
  hasProfile: boolean;
  onChanged: () => void;
}

/** Where a customer lets its invoices be collected, or stops that. */
export function CollectionPart({ collection, hasProfile, onChanged }: Props) {
  const { tenant, can } = useTenant();
  const { available, mandate } = collection;
  const manages = can('billing:manage');
  const pending = mandate?.status === 'pending';

  // Whoever comes back from the bank wants to see the result now, not after the next round.
  const asked = useRef(false);
  useEffect(() => {
    if (!pending || !manages || asked.current) return;
    asked.current = true;
    callApi('/billing/mandate/check', 'POST', undefined, tenant.id).then(onChanged, () => {
      // It is also looked at in the background, so there is nothing to report.
    });
  }, [pending, manages, tenant.id, onChanged]);

  if (!available) return null;
  const start = (
    <ApiForm
      done={null}
      submitLabel={pending ? 'Verder met instellen' : 'Automatisch betalen instellen'}
      errors={{
        403: 'In supportmodus kan dit niet. Alleen de klant kan deze toestemming geven.',
        409: 'Dit is net ingesteld of gestart. Laad de pagina opnieuw.',
        502: 'De betaaldienst antwoordt nu niet. Probeer het later opnieuw.',
      }}
      onSubmit={async () => {
        const body = { accept: true, termsVersion: MANDATE_TERMS_VERSION };
        const answer = await callApi('/billing/mandate', 'POST', body, tenant.id);
        window.location.assign(mandateCheckoutSchema.parse(answer).checkoutUrl);
      }}
    >
      {/* Another meaning of this text needs a higher MANDATE_TERMS_VERSION. */}
      <label className="check">
        <input type="checkbox" required />
        Ik geef DSignOS toestemming om elke factuur automatisch te innen, via Mollie. Het bedrag kan
        per maand verschillen. De factuur is de aankondiging, en innen kan vanaf de dag dat ik ze
        krijg.
      </label>
      <small>
        Je doet eerst een betaling van 2 cent, om je rekening te bevestigen. Je kunt dit altijd
        stopzetten. Een domiciliëring kun je tot 8 weken na de afname laten terugbetalen door je
        bank.
      </small>
    </ApiForm>
  );
  return (
    <section className="narrow">
      <h2>Automatisch betalen</h2>
      {mandate?.status === 'active' ? (
        <p>
          Aan sinds {localDate(mandate.acceptedAt)}. Nieuwe facturen worden geïnd van je{' '}
          {mandateText(mandate)}.
        </p>
      ) : pending ? (
        <p>Je hebt dit gestart, maar de eerste betaling is nog niet bevestigd.</p>
      ) : (
        <p>Laat je facturen automatisch innen, dan hoef je er niet meer aan te denken.</p>
      )}
      {manages && mandate?.status !== 'active' && hasProfile && start}
      {manages && !hasProfile && <p>Vul eerst hieronder je factuurgegevens in.</p>}
      {manages && mandate && (
        <ConfirmButton
          done="Automatisch betalen stopgezet"
          label={pending ? 'Annuleren' : 'Stopzetten'}
          question="Automatisch betalen stopzetten? Volgende facturen betaal je dan zelf. Wat nu al geïnd wordt, gaat nog door."
          confirmLabel="Ja, stopzetten"
          errors={{ 502: 'De betaaldienst antwoordt nu niet. Probeer het later opnieuw.' }}
          onConfirm={async () => {
            await callApi('/billing/mandate', 'DELETE', undefined, tenant.id);
            onChanged();
          }}
        />
      )}
    </section>
  );
}
