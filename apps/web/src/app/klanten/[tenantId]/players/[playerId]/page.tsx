'use client';

import {
  type CommandType,
  type PlayerDetail,
  playerDetailSchema,
  type Telemetry,
} from '@dsignos/contracts';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';
import { ApiForm, field } from '../../../../../components/api-form';
import { ConfirmButton } from '../../../../../components/confirm-button';
import { PlayerForm } from '../../../../../components/player-form';
import { PlayerProgram } from '../../../../../components/player-program';
import { PLAYER_POLL_MS, PlayerStatus } from '../../../../../components/player-status';
import { Loaded, useResource } from '../../../../../components/resource';
import { useTenant } from '../../../../../components/tenant';
import { callApi } from '../../../../../lib/api';
import {
  COMMAND_LABELS,
  COMMAND_STATUS_LABELS,
  dateTime,
  duration,
  gigabytes,
  NETWORK_LABELS,
  PLAYER_STATE_LABELS,
} from '../../../../../lib/labels';

export default function PlayerPage() {
  const { playerId } = useParams<{ playerId: string }>();
  return <PlayerScreen key={playerId} playerId={playerId} />;
}

function PlayerScreen({ playerId }: { playerId: string }) {
  const { tenant, can, support } = useTenant();
  const router = useRouter();
  const path = `/players/${encodeURIComponent(playerId)}`;
  const resource = useResource(
    useCallback(
      async () => playerDetailSchema.parse(await callApi(path, 'GET', undefined, tenant.id)),
      [path, tenant.id],
    ),
    // In support mode every request ends up in the audit log of the customer, so do not repeat it.
    support ? {} : { pollMs: PLAYER_POLL_MS },
  );
  const list = `/klanten/${tenant.id}/players`;
  const [saved, setSaved] = useState(false);
  return (
    <>
      <p>
        <Link href={list}>Terug naar players</Link>
      </p>
      {/* 400: the address of this page does not hold a valid id. */}
      <Loaded resource={resource} errors={{ 400: 'Deze player bestaat niet.' }}>
        {(player) => (
          <div className="narrow">
            <div className="heading">
              <h1>{player.name}</h1>
              <button type="button" className="secondary" onClick={resource.reload}>
                Status verversen
              </button>
            </div>
            <Facts player={player} />
            {can('schedules:read') && <PlayerProgram player={player} />}
            {can('players:manage') && (
              <>
                <Pairing player={player} path={path} onChange={resource.reload} />
                <Commands player={player} path={path} onChange={resource.reload} />
                <h2>Gegevens</h2>
                <PlayerForm
                  player={player}
                  onSave={async (body) => {
                    setSaved(false);
                    await callApi(path, 'PATCH', body, tenant.id);
                    setSaved(true);
                    resource.reload();
                  }}
                >
                  {saved && <p role="status">Opgeslagen.</p>}
                </PlayerForm>
                <hr />
                <ConfirmButton
                  label="Player verwijderen"
                  question={`${player.name} definitief verwijderen? Het toestel verliest zijn toegang.`}
                  confirmLabel="Ja, verwijderen"
                  onConfirm={async () => {
                    await callApi(path, 'DELETE', undefined, tenant.id);
                    router.push(list);
                  }}
                />
              </>
            )}
          </div>
        )}
      </Loaded>
    </>
  );
}

function Facts({ player }: { player: PlayerDetail }) {
  return (
    <dl>
      <dt>Status</dt>
      <dd>
        <PlayerStatus status={player.status} />
      </dd>
      <dt>Laatst gezien</dt>
      <dd>{player.lastSeenAt ? dateTime(player.lastSeenAt) : 'Nog niet'}</dd>
      <dt>Locatie</dt>
      <dd>{player.location?.name ?? 'Geen'}</dd>
      <dt>Schermgroep</dt>
      <dd>{player.screenGroup?.name ?? 'Geen'}</dd>
      <dt>Tijdzone</dt>
      <dd>{player.timezone}</dd>
      {player.telemetry && <Measurements {...player.telemetry} />}
    </dl>
  );
}

function Measurements(telemetry: Telemetry) {
  const { network, temperatureC } = telemetry;
  const signal = network.signalPercent === undefined ? '' : `, signaal ${network.signalPercent}%`;
  return (
    <>
      <dt>Weergave</dt>
      <dd>{PLAYER_STATE_LABELS[telemetry.state]}</dd>
      <dt>Toestel</dt>
      <dd>{telemetry.deviceModel ?? 'Onbekend'}</dd>
      <dt>Softwareversie</dt>
      <dd>{telemetry.softwareVersion}</dd>
      <dt>Staat aan</dt>
      <dd>{duration(telemetry.uptimeSeconds)}</dd>
      <dt>Vrije opslag</dt>
      <dd>
        {gigabytes(telemetry.diskFreeBytes)} van {gigabytes(telemetry.diskTotalBytes)}
      </dd>
      <dt>Temperatuur</dt>
      <dd>{temperatureC === null ? 'Onbekend' : `${Math.round(temperatureC)} °C`}</dd>
      <dt>Netwerk</dt>
      <dd>
        {NETWORK_LABELS[network.type]}
        {signal}
        {network.localIp && ` (${network.localIp})`}
      </dd>
    </>
  );
}

interface PartProps {
  player: PlayerDetail;
  path: string;
  onChange: () => void;
}

function Pairing({ player, path, onChange }: PartProps) {
  const { tenant } = useTenant();
  const [paired, setPaired] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const isPaired = player.status === 'online' || player.status === 'offline';
  return (
    <section>
      <h2>Toestel koppelen</h2>
      {isPaired && paired && <p role="status">Het toestel is gekoppeld.</p>}
      {isPaired && !replacing ? (
        <div className="actions">
          <button type="button" className="secondary" onClick={() => setReplacing(true)}>
            Ander toestel koppelen
          </button>
          <ConfirmButton
            label="Toegang intrekken"
            question="Toegang van dit toestel intrekken? Daarna moet je opnieuw koppelen."
            confirmLabel="Ja, intrekken"
            onConfirm={async () => {
              await callApi(`${path}/credential`, 'DELETE', undefined, tenant.id);
              setPaired(false);
              onChange();
            }}
          />
        </div>
      ) : (
        <>
          {isPaired && <p>Het huidige toestel verliest meteen zijn toegang.</p>}
          <ApiForm
            submitLabel="Koppelen"
            errors={{
              400: 'Deze code klopt niet of is verlopen. Kijk of het scherm een nieuwe code toont.',
            }}
            onSubmit={async (data) => {
              await callApi(`${path}/pair`, 'POST', { code: field(data, 'code') }, tenant.id);
              setPaired(true);
              setReplacing(false);
              onChange();
            }}
          >
            <label>
              Code op het scherm
              <input
                name="code"
                className="code"
                placeholder="ABCD-1234"
                maxLength={20}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                required
              />
            </label>
          </ApiForm>
          {isPaired && (
            <p>
              <button type="button" className="secondary" onClick={() => setReplacing(false)}>
                Annuleren
              </button>
            </p>
          )}
        </>
      )}
    </section>
  );
}

// A screenshot can be ordered through the API, but there is nowhere to show it before sprint 6.
const BUTTONS: [CommandType, string][] = [
  ['refresh', 'Inhoud vernieuwen'],
  ['reboot', 'Toestel herstarten'],
];

function Commands({ player, path, onChange }: PartProps) {
  const { tenant } = useTenant();
  const isPaired = player.status === 'online' || player.status === 'offline';
  if (!isPaired && player.commands.length === 0) return null;
  return (
    <section>
      <h2>Opdrachten</h2>
      {isPaired && (
        <>
          <p>
            De player haalt een opdracht op bij zijn volgende melding. Lukt dat niet binnen een
            kwartier, dan vervalt ze.
          </p>
          <div className="actions">
            {BUTTONS.map(([type, label]) => (
              <ConfirmButton
                key={type}
                harmless
                label={label}
                question={`${label}?`}
                confirmLabel="Ja, versturen"
                errors={{ 409: 'Deze opdracht wacht al op de player.' }}
                onConfirm={async () => {
                  await callApi(`${path}/commands`, 'POST', { type }, tenant.id);
                  onChange();
                }}
              />
            ))}
          </div>
        </>
      )}
      {player.commands.length > 0 && (
        <div className="scroll">
          <table aria-label="Laatste opdrachten">
            <thead>
              <tr>
                <th scope="col">Opdracht</th>
                <th scope="col">Gevraagd</th>
                <th scope="col">Resultaat</th>
              </tr>
            </thead>
            <tbody>
              {player.commands.map((command) => (
                <tr key={command.id}>
                  <td>{COMMAND_LABELS[command.type]}</td>
                  <td>{dateTime(command.createdAt)}</td>
                  <td>
                    {COMMAND_STATUS_LABELS[command.status]}
                    {command.error && <small>{command.error}</small>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
