'use client';

import type { BillingProfile } from '@dsignos/contracts';
import { useState } from 'react';
import { ApiForm, field } from './api-form';

interface Props {
  profile: BillingProfile | null;
  onSave: (body: object) => Promise<void>;
}

/** Who gets the invoices. Only companies in Belgium for now. */
export function BillingProfileForm({ profile, onSave }: Props) {
  const [saved, setSaved] = useState(false);
  return (
    <ApiForm
      submitLabel="Factuurgegevens opslaan"
      errors={{
        400: 'Controleer het ondernemingsnummer, de postcode en het e-mailadres. Alleen Belgische ondernemingen kunnen een factuur krijgen.',
      }}
      onSubmit={async (data) => {
        setSaved(false);
        const texts = ['legalName', 'enterpriseNumber', 'email', 'street', 'postalCode', 'city'];
        await onSave({
          ...Object.fromEntries(texts.map((name) => [name, field(data, name).trim()])),
          vatLiable: data.has('vatLiable'),
        });
        setSaved(true);
      }}
    >
      <label>
        Officiële naam
        <input name="legalName" defaultValue={profile?.legalName} maxLength={120} required />
      </label>
      <label>
        Ondernemingsnummer
        <input
          name="enterpriseNumber"
          defaultValue={profile?.enterpriseNumber}
          placeholder="0123.456.789"
          maxLength={30}
          required
        />
      </label>
      <label className="check">
        <input name="vatLiable" type="checkbox" defaultChecked={profile?.vatLiable ?? true} />
        Btw-plichtig, dus facturen gaan ook via Peppol
      </label>
      <label>
        E-mailadres voor facturen
        <input name="email" type="email" defaultValue={profile?.email} required />
      </label>
      <label>
        Straat en nummer
        <input name="street" defaultValue={profile?.street} maxLength={200} required />
      </label>
      <div className="columns">
        <label>
          Postcode
          <input name="postalCode" defaultValue={profile?.postalCode} maxLength={4} required />
        </label>
        <label>
          Plaats
          <input name="city" defaultValue={profile?.city} maxLength={100} required />
        </label>
      </div>
      {saved && <p role="status">Opgeslagen.</p>}
    </ApiForm>
  );
}
