'use client';

import {
  type ApiKey,
  type ApiKeyAccess,
  apiKeyAccessSchema,
  apiKeysSchema,
  createdApiKeySchema,
  type CreatedApiKey,
} from '@dsignos/contracts';
import { useCallback, useState } from 'react';
import { ApiForm, field } from '../../../../components/api-form';
import { ConfirmButton } from '../../../../components/confirm-button';
import { IfInPlan } from '../../../../components/not-in-plan';
import { Loaded, useResource } from '../../../../components/resource';
import { useTenant } from '../../../../components/tenant';
import { callApi } from '../../../../lib/api';
import { API_KEY_ACCESS_LABELS, dateTime } from '../../../../lib/labels';

const PERIODS = [
  [30, '30 dagen'],
  [90, '90 dagen'],
  [365, 'een jaar'],
] as const;

export default function ConnectionsPage() {
  const { can } = useTenant();
  if (!can('api-keys:manage')) return <p role="alert">Je rol laat dit niet toe.</p>;
  return <Connections />;
}

function Connections() {
  const { tenant } = useTenant();
  const keys = useResource(
    useCallback(
      async () => apiKeysSchema.parse(await callApi('/api-keys', 'GET', undefined, tenant.id)),
      [tenant.id],
    ),
  );
  return (
    <>
      <h1>Koppelingen</h1>
      <p>
        Koppel je eigen AI-assistent aan je schermen. Daarna kun je gewoon vragen: “Welke schermen
        zijn offline?”, “Zet de dagsoep op uitverkocht” of “Toon de actie een uur lang op het scherm
        aan de toog”. Elke assistent krijgt een eigen sleutel, die je hier altijd kunt intrekken.
      </p>
      <Loaded resource={keys}>
        {(all) =>
          all.length === 0 ? (
            <p>Er zijn nog geen sleutels.</p>
          ) : (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Naam</th>
                    <th scope="col">Mag</th>
                    <th scope="col">Werkt tot</th>
                    <th scope="col">Laatst gebruikt</th>
                    <th scope="col">Intrekken</th>
                  </tr>
                </thead>
                <tbody>
                  {all.map((key) => (
                    <KeyRow key={key.id} apiKey={key} onChange={keys.reload} />
                  ))}
                </tbody>
              </table>
            </div>
          )
        }
      </Loaded>
      <IfInPlan feature="assistants">
        <AddKey onAdded={keys.reload} />
      </IfInPlan>
    </>
  );
}

function KeyRow({ apiKey, onChange }: { apiKey: ApiKey; onChange: () => void }) {
  const { tenant } = useTenant();
  const { id, name, access, ending, createdBy, expiresAt, lastUsedAt } = apiKey;
  // The page is loaded again after each change, so the time of loading is precise enough.
  const [now] = useState(() => Date.now());
  return (
    <tr>
      <td>
        {name}
        <small>
          Eindigt op {ending}, gemaakt door {createdBy.name}
        </small>
      </td>
      <td>{API_KEY_ACCESS_LABELS[access]}</td>
      <td>
        {dateTime(expiresAt)}
        {Date.parse(expiresAt) <= now && <small>Verlopen, werkt niet meer</small>}
      </td>
      <td>{lastUsedAt ? dateTime(lastUsedAt) : 'Nog nooit'}</td>
      <td>
        <ConfirmButton
          done="Sleutel ingetrokken"
          about={name}
          label="Intrekken"
          question={`${name} intrekken? De assistent kan er dan meteen niet meer in.`}
          confirmLabel="Ja, intrekken"
          onConfirm={async () => {
            await callApi(`/api-keys/${id}`, 'DELETE', undefined, tenant.id);
            onChange();
          }}
        />
      </td>
    </tr>
  );
}

function AddKey({ onAdded }: { onAdded: () => void }) {
  const { tenant } = useTenant();
  const [made, setMade] = useState<CreatedApiKey>();
  const [access, setAccess] = useState<ApiKeyAccess>('read');
  if (made) return <NewKey made={made} onDone={() => setMade(undefined)} />;
  return (
    <section className="narrow">
      <h2>Assistent koppelen</h2>
      <ApiForm
        done="Sleutel gemaakt"
        about={(data) => field(data, 'name')}
        submitLabel="Sleutel maken"
        errors={{ 409: 'Er zijn al 20 sleutels. Trek er eerst een in die je niet meer gebruikt.' }}
        onSubmit={async (data) => {
          const body = { name: field(data, 'name'), access, days: Number(field(data, 'days')) };
          setMade(createdApiKeySchema.parse(await callApi('/api-keys', 'POST', body, tenant.id)));
          onAdded();
        }}
      >
        <label>
          Naam
          <input
            name="name"
            maxLength={120}
            required
            placeholder="Bijvoorbeeld: Claude van Sofie"
          />
        </label>
        <label>
          Wat mag de assistent?
          <select
            value={access}
            onChange={({ target }) => setAccess(apiKeyAccessSchema.parse(target.value))}
          >
            {apiKeyAccessSchema.options.map((option) => (
              <option key={option} value={option}>
                {API_KEY_ACCESS_LABELS[option]}
              </option>
            ))}
          </select>
          <small>
            {access === 'read'
              ? 'De assistent ziet schermen, inhoud, producten en planning, en verandert niets.'
              : 'De assistent kan ook iets tonen of inplannen, prijzen en uitverkocht wijzigen, en een scherm herstarten. Dat staat meteen op je schermen, behalve prijzen: die moet de assistent of jij nog publiceren.'}{' '}
            Noodberichten, leden, reclame en facturen blijven altijd afgesloten.
          </small>
        </label>
        <label>
          Hoelang werkt de sleutel?
          <select name="days" defaultValue={90}>
            {PERIODS.map(([days, label]) => (
              <option key={days} value={days}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </ApiForm>
    </section>
  );
}

function NewKey({ made, onDone }: { made: CreatedApiKey; onDone: () => void }) {
  const show = (label: string, value: string) => (
    <label>
      {label}
      <input readOnly value={value} onFocus={({ target }) => target.select()} />
    </label>
  );
  return (
    <section className="narrow">
      <h2>Sleutel voor {made.name}</h2>
      <p role="status">
        <strong>Kopieer de sleutel nu.</strong> Om veiligheidsredenen tonen we hem maar één keer.
        Wie hem heeft, kan er hetzelfde mee als je assistent.
      </p>
      <div className="stack">
        {show('Adres van de server (MCP)', `${location.origin}/api/v1/mcp`)}
        {show('Naam van de header', 'Authorization')}
        {show('Waarde van de header, met je sleutel', `Bearer ${made.key}`)}
      </div>
      <p>
        Voeg in je assistent een eigen connector of MCP-server toe, en vul daar deze drie gegevens
        in. De assistent moet een vaste sleutel in een header ondersteunen.
      </p>
      <p>
        Een assistent op internet bereikt dit adres alleen als DSignOS een openbaar https-adres
        heeft. Op een intern adres werkt enkel een assistent op een computer in hetzelfde netwerk.
      </p>
      <button type="button" onClick={onDone}>
        Ik heb de sleutel bewaard
      </button>
    </section>
  );
}
