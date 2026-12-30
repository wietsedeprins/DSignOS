'use client';

import { useState } from 'react';
import { ApiForm, field } from '../../../../components/api-form';
import { useSession } from '../../../../components/session';
import { useTenant } from '../../../../components/tenant';
import { TimezoneSelect } from '../../../../components/timezone-select';
import { callApi } from '../../../../lib/api';
import { STATUS_LABELS } from '../../../../lib/labels';

export default function DetailsPage() {
  const { tenant, can } = useTenant();
  const session = useSession();
  const [saved, setSaved] = useState(false);
  return (
    <div className="narrow">
      <h1>Gegevens</h1>
      <dl>
        {!can('tenant:update') && (
          <>
            <dt>Naam</dt>
            <dd>{tenant.name}</dd>
            <dt>Standaardtijdzone</dt>
            <dd>{tenant.defaultTimezone}</dd>
          </>
        )}
        <dt>Korte naam</dt>
        <dd>{tenant.slug}</dd>
        <dt>Status</dt>
        <dd>{STATUS_LABELS[tenant.status]}</dd>
      </dl>
      {can('tenant:update') && (
        <ApiForm
          submitLabel="Wijzigingen opslaan"
          onSubmit={async (data) => {
            setSaved(false);
            await callApi(
              '/tenants/current',
              'PATCH',
              { name: field(data, 'name'), defaultTimezone: field(data, 'defaultTimezone') },
              tenant.id,
            );
            setSaved(true);
            // Also opens the tenant again, because the session holds the name too.
            session.reload();
          }}
        >
          <label>
            Naam
            <input name="name" defaultValue={tenant.name} maxLength={120} required />
          </label>
          <label>
            Standaardtijdzone voor nieuwe locaties
            <TimezoneSelect name="defaultTimezone" value={tenant.defaultTimezone} />
          </label>
          {saved && <p role="status">Opgeslagen.</p>}
        </ApiForm>
      )}
    </div>
  );
}
