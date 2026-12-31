'use client';

import {
  type CommandType,
  groupCommandSchema,
  type PlayerDetail,
  type ScreenGroup,
} from '@dsignos/contracts';
import { useState } from 'react';
import { callApi } from '../lib/api';
import {
  byName,
  COMMAND_LABELS,
  COMMAND_STATUS_LABELS,
  commandError,
  dateTime,
  groupCommandText,
} from '../lib/labels';
import { ApiForm, field } from './api-form';
import { ConfirmButton } from './confirm-button';
import { useTenant } from './tenant';

export const isPaired = ({ status }: PlayerDetail) => status === 'online' || status === 'offline';

interface Props {
  player: PlayerDetail;
  path: string;
  onChange: () => void;
}

const BUTTONS: [CommandType, string][] = [
  ['refresh', 'Inhoud vernieuwen'],
  ['reboot', 'Toestel herstarten'],
];

/** Without a question first: switching it back is just as easy. */
export const TV_BUTTONS: [CommandType, string][] = [
  ['tv_on', 'Tv aan'],
  ['tv_off', 'Tv uit'],
  ['tv_auto', 'Uren volgen'],
];

const VOLUME_HINT =
  'Dit is het volume van de player, niet dat van de televisie. Alleen een afspeellijst op het hele scherm heeft geluid.';

export function PlayerCommands({ player, path, onChange }: Props) {
  const { tenant } = useTenant();
  if (!isPaired(player) && player.commands.length === 0) return null;
  return (
    <section>
      <h2>Opdrachten</h2>
      {isPaired(player) && (
        <>
          <p>
            De player haalt een opdracht op bij zijn volgende melding. Lukt dat niet binnen een
            kwartier, dan vervalt ze.
          </p>
          <div className="actions">
            {BUTTONS.map(([type, label]) => (
              <ConfirmButton
                done="Opdracht verstuurd"
                about={label}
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
          <Volume player={player} path={path} onChange={onChange} />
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
                  <td>
                    {COMMAND_LABELS[command.type]}
                    {command.volume !== null && ` ${command.volume}%`}
                  </td>
                  <td>{dateTime(command.createdAt)}</td>
                  <td>
                    {COMMAND_STATUS_LABELS[command.status]}
                    {command.error && <small>{commandError(command.error)}</small>}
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

function Volume({ player, path, onChange }: Props) {
  const { tenant } = useTenant();
  const reported = player.telemetry?.volume ?? 100;
  const [chosen, setChosen] = useState<number>();
  const volume = chosen ?? reported;
  return (
    <ApiForm
      done="Opdracht verstuurd"
      about={`Volume: ${volume}%`}
      submitLabel="Volume instellen"
      hideSubmit={volume === reported}
      onSubmit={async () => {
        const command = { type: 'set_volume', volume };
        await callApi(`${path}/commands`, 'POST', command, tenant.id);
        onChange();
      }}
    >
      <label>
        Volume: {volume}%
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          value={volume}
          onChange={(event) => setChosen(Number(event.target.value))}
        />
        <small>{VOLUME_HINT}</small>
      </label>
    </ApiForm>
  );
}

const GROUP_CHOICES: [CommandType, string][] = [
  ...BUTTONS,
  ['screenshot', 'Schermafdruk maken'],
  ['set_volume', 'Volume instellen'],
  ...TV_BUTTONS,
];

/** The same command for all screens of a group. */
export function GroupCommands({ groups }: { groups: ScreenGroup[] }) {
  const { tenant } = useTenant();
  const [type, setType] = useState<CommandType>('refresh');
  const [result, setResult] = useState<string>();
  const filled = groups.filter(({ playerCount }) => playerCount > 0);
  if (filled.length === 0) return null;
  return (
    <section className="narrow">
      <h2>Opdracht voor een hele groep</h2>
      <ApiForm
        done="Opdracht verstuurd"
        submitLabel="Versturen naar de groep"
        onSubmit={async (data) => {
          setResult(undefined);
          const command = {
            type,
            ...(type === 'set_volume' && { volume: Number(field(data, 'volume')) }),
          };
          const path = `/screen-groups/${field(data, 'group')}/commands`;
          const answer = await callApi(path, 'POST', command, tenant.id);
          setResult(groupCommandText(groupCommandSchema.parse(answer)));
        }}
      >
        <label>
          Schermgroep
          <select name="group">
            {byName(filled, ({ name }) => name).map(({ id, name, playerCount }) => (
              <option key={id} value={id}>
                {name} ({playerCount})
              </option>
            ))}
          </select>
        </label>
        <label>
          Opdracht
          <select value={type} onChange={(event) => setType(event.target.value as CommandType)}>
            {GROUP_CHOICES.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {type === 'set_volume' && (
          <label>
            Volume in procent
            <input name="volume" type="number" min={0} max={100} defaultValue={50} required />
            <small>{VOLUME_HINT}</small>
          </label>
        )}
        {result && <p role="status">{result}</p>}
      </ApiForm>
    </section>
  );
}
