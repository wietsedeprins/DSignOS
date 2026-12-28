'use client';

import { useRouter } from 'next/navigation';
import { LocationForm } from '../../../../../components/location-form';
import { useTenant } from '../../../../../components/tenant';
import { callApi } from '../../../../../lib/api';

export default function NewLocationPage() {
  const router = useRouter();
  const { tenant, can } = useTenant();
  if (!can('locations:manage')) return <p role="alert">Je rol laat dit niet toe.</p>;
  return (
    <div className="narrow">
      <h1>Locatie toevoegen</h1>
      <LocationForm
        defaultTimezone={tenant.defaultTimezone}
        onSave={async (body) => {
          await callApi('/locations', 'POST', body, tenant.id);
          router.push(`/klanten/${tenant.id}/locaties`);
        }}
      />
    </div>
  );
}
