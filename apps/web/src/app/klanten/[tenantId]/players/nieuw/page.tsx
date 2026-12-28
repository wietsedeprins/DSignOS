'use client';

import { playerSchema } from '@dsignos/contracts';
import { useRouter } from 'next/navigation';
import { PlayerForm } from '../../../../../components/player-form';
import { useTenant } from '../../../../../components/tenant';
import { callApi } from '../../../../../lib/api';

export default function NewPlayerPage() {
  const router = useRouter();
  const { tenant, can } = useTenant();
  if (!can('players:manage')) return <p role="alert">Je rol laat dit niet toe.</p>;
  return (
    <div className="narrow">
      <h1>Player toevoegen</h1>
      <PlayerForm
        onSave={async (body) => {
          const player = playerSchema.parse(await callApi('/players', 'POST', body, tenant.id));
          // There the device can be paired, which is the next step.
          router.push(`/klanten/${tenant.id}/players/${player.id}`);
        }}
      />
    </div>
  );
}
