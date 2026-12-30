'use client';

import { type PlayerDetail, playerDetailSchema, type Telemetry } from '@dsignos/contracts';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';
import { ApiForm, field } from '../../../../../components/api-form';
import { ConfirmButton } from '../../../../../components/confirm-button';
import { isPaired, PlayerCommands } from '../../../../../components/player-commands';
import { PlayerForm } from '../../../../../components/player-form';
import { PlayerHistory } from '../../../../../components/player-history';
import {
  PlayerOutages,
  PlayerPlayback,
  PlayerScreenshot,
} from '../../../../../components/player-monitoring';
import { PlayerProgram } from '../../../../../components/player-program';
import { PlayerTelevision } from '../../../../../components/player-television';
import { PLAYER_POLL_MS, PlayerStatus } from '../../../../../components/player-status';
import { HeldVersion, PlayerVersions } from '../../../../../components/player-versions';
import { Loaded, useResource } from '../../../../../components/resource';
import { useTenant } from '../../../../../components/tenant';
import { callApi } from '../../../../../lib/api';
import {
  dateTime,
  duration,
  gigabytes,
  NETWORK_LABELS,
  PLAYER_STATE_LABELS,
  playingText,
  problemText,
  updateText,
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
            <HeldVersion player={player} path={path} onChange={resource.reload} />
            <Facts player={player} />
            <PlayerScreenshot player={player} path={path} onChange={resource.reload} />
            <PlayerTelevision player={player} path={path} onChange={resource.reload} />
            {can('schedules:read') && <PlayerProgram player={player} />}
            <PlayerPlayback player={player} />
            <PlayerOutages player={player} />
            <PlayerHistory path={path} />
            <PlayerVersions
              // Another version means another list.
              key={`${player.manifest.latest} ${player.manifest.active} ${player.heldVersion}`}
              player={player}
              path={path}
              onChange={resource.reload}
            />
            {can('players:manage') && (
              <>
                <Pairing player={player} path={path} onChange={resource.reload} />
                <PlayerCommands player={player} path={path} onChange={resource.reload} />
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
      {isPaired(player) && (
        <>
          {player.problem && (
            <>
              <dt>Probleem</dt>
              <dd className="problem">{problemText(player.problem)}</dd>
            </>
          )}
          <dt>{player.status === 'online' ? 'Speelt nu' : 'Speelde het laatst'}</dt>
          <dd>{playingText(player)}</dd>
          <dt>Inhoud</dt>
          <dd>{updateText(player) ?? 'nog niet opgehaald'}</dd>
        </>
      )}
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
      {telemetry.volume !== undefined && (
        <>
          <dt>Volume</dt>
          <dd>{telemetry.volume}%</dd>
        </>
      )}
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
  const hasDevice = isPaired(player);
  return (
    <section>
      <h2>Toestel koppelen</h2>
      {hasDevice && paired && <p role="status">Het toestel is gekoppeld.</p>}
      {hasDevice && !replacing ? (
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
          {hasDevice && <p>Het huidige toestel verliest meteen zijn toegang.</p>}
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
          {hasDevice && (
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
