'use client';

import { pageSchema, tenantSchema } from '@dsignos/contracts';
import { callApi, fetchAll } from '../lib/api';
import { ApiForm, field } from './api-form';
import { Loaded, useResource } from './resource';

const tenantPages = pageSchema(tenantSchema);
export const loadTenants = () => fetchAll('/platform/tenants', tenantPages);

/** Staff only see data of a customer in support mode: temporarily, and with a reason. */
export function SupportForm({ tenantId, onStarted }: { tenantId: string; onStarted: () => void }) {
  const tenants = useResource(loadTenants);
  return (
    <Loaded resource={tenants}>
      {(all) => {
        const tenant = all.find(({ id }) => id === tenantId);
        if (!tenant) return <p role="alert">Deze klant bestaat niet.</p>;
        return (
          <div className="narrow">
            <h1>Supportmodus voor {tenant.name}</h1>
            <p>
              Je krijgt tijdelijk toegang tot de gegevens van deze klant. Je reden en alles wat je
              bekijkt of wijzigt, komen in het auditlog van de klant.
            </p>
            <ApiForm
              done="Supportmodus gestart"
              submitLabel="Supportmodus starten"
              onSubmit={async (data) => {
                await callApi('/platform/support-sessions', 'POST', {
                  tenantId,
                  reason: field(data, 'reason'),
                  durationMinutes: Number(field(data, 'durationMinutes')),
                });
                onStarted();
              }}
            >
              <label>
                Reden (minstens 10 tekens)
                <input name="reason" minLength={10} maxLength={500} required />
              </label>
              <label>
                Duur
                <select name="durationMinutes" defaultValue="60">
                  <option value="15">15 minuten</option>
                  <option value="60">1 uur</option>
                  <option value="240">4 uur</option>
                </select>
              </label>
            </ApiForm>
          </div>
        );
      }}
    </Loaded>
  );
}
