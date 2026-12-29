'use client';

import { type OutageSettings, outageSettingsSchema } from '@dsignos/contracts';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { ApiForm, field } from '../../../../../components/api-form';
import { Loaded, useResource } from '../../../../../components/resource';
import { useTenant } from '../../../../../components/tenant';
import { callApi } from '../../../../../lib/api';
import { ROLE_LABELS } from '../../../../../lib/labels';

const PATH = '/outage-settings';

export default function OutageSettingsPage() {
  const { tenant } = useTenant();
  const settings = useResource(
    useCallback(
      async () => outageSettingsSchema.parse(await callApi(PATH, 'GET', undefined, tenant.id)),
      [tenant.id],
    ),
  );
  return (
    <div className="narrow">
      <p>
        <Link href={`/klanten/${tenant.id}/players`}>Terug naar players</Link>
      </p>
      <h1>Meldingen</h1>
      <p>
        Blijft een scherm te lang stil, dan sturen we een mail. Er gaat hoogstens één mail per
        kwartier uit, met alle schermen samen. Een scherm dat even wegvalt en terugkomt, meldt zich
        niet telkens opnieuw.
      </p>
      <Loaded resource={settings}>{(data) => <SettingsForm settings={data} />}</Loaded>
      <p>
        <small>
          Wil je voor één scherm geen mails? Zet dat dan uit bij de gegevens van die player.
        </small>
      </p>
    </div>
  );
}

function SettingsForm({ settings }: { settings: OutageSettings }) {
  const { tenant } = useTenant();
  const [saved, setSaved] = useState(false);
  return (
    <ApiForm
      submitLabel="Opslaan"
      onSubmit={async (data) => {
        setSaved(false);
        const body = {
          offlineAfterMinutes: Number(field(data, 'minutes')),
          recipientIds: data.getAll('recipient'),
        };
        await callApi(PATH, 'PUT', body, tenant.id);
        setSaved(true);
      }}
    >
      <label>
        Mail na hoeveel minuten zonder teken van leven
        <input
          name="minutes"
          type="number"
          min={2}
          max={1440}
          defaultValue={settings.offlineAfterMinutes}
          required
        />
      </label>
      <fieldset>
        <legend>Wie krijgt de mails?</legend>
        {settings.members.map(({ userId, displayName, email, role, receivesMail }) => (
          <label key={userId} className="check">
            <input type="checkbox" name="recipient" value={userId} defaultChecked={receivesMail} />
            <span>
              {displayName}
              <small>
                {email}, {ROLE_LABELS[role]}
              </small>
            </span>
          </label>
        ))}
      </fieldset>
      {saved && <p role="status">Opgeslagen.</p>}
    </ApiForm>
  );
}
