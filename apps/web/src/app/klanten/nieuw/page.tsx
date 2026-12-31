'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ApiForm, field } from '../../../components/api-form';
import { useSession } from '../../../components/session';
import { TimezoneSelect } from '../../../components/timezone-select';
import { callApi } from '../../../lib/api';
import { toSlug } from '../../../lib/labels';

export default function NewCustomerPage() {
  const { platformRole } = useSession().me.user;
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [created, setCreated] = useState<{ name: string; email: string }>();

  if (platformRole !== 'platform_admin') {
    return <p role="alert">Alleen een platformbeheerder kan klanten toevoegen.</p>;
  }
  if (created) {
    return (
      <>
        <h1>Klant toegevoegd</h1>
        <p role="status">
          {created.name} is aangemaakt. We sturen de eigenaar een e-mail op {created.email}.
        </p>
        <p>
          <Link href="/klanten">Terug naar klanten</Link>
        </p>
      </>
    );
  }
  return (
    <div className="narrow">
      <h1>Klant toevoegen</h1>
      <ApiForm
        done="Klant toegevoegd"
        about={(data) => field(data, 'name')}
        submitLabel="Klant toevoegen"
        errors={{ 409: 'Deze korte naam is al in gebruik. Kies een andere.' }}
        onSubmit={async (data) => {
          const name = field(data, 'name');
          const email = field(data, 'ownerEmail');
          await callApi('/platform/tenants', 'POST', {
            name,
            slug: field(data, 'slug'),
            defaultTimezone: field(data, 'defaultTimezone'),
            owner: { email, displayName: field(data, 'ownerName') },
          });
          setCreated({ name, email });
        }}
      >
        <label>
          Naam van de organisatie
          <input
            name="name"
            maxLength={120}
            required
            onChange={(event) => {
              if (!slugEdited) setSlug(toSlug(event.target.value));
            }}
          />
        </label>
        <label>
          Korte naam (kleine letters, cijfers en koppeltekens)
          <input
            name="slug"
            value={slug}
            minLength={2}
            maxLength={63}
            pattern="[a-z0-9]+(-[a-z0-9]+)*"
            required
            onChange={(event) => {
              setSlug(event.target.value);
              setSlugEdited(event.target.value !== '');
            }}
          />
        </label>
        <label>
          Tijdzone
          <TimezoneSelect name="defaultTimezone" value="Europe/Brussels" />
        </label>
        <fieldset>
          <legend>Eigenaar</legend>
          <label>
            Naam
            <input name="ownerName" maxLength={120} required />
          </label>
          <label>
            E-mailadres
            <input name="ownerEmail" type="email" maxLength={254} required />
          </label>
        </fieldset>
      </ApiForm>
    </div>
  );
}
