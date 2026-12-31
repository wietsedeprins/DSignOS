'use client';

import {
  type CommandType,
  locationSchema,
  type OpeningHours,
  type PlayerDetail,
  type ScreenHours,
  type TvOff,
  tvOffSchema,
} from '@dsignos/contracts';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { callApi } from '../lib/api';
import { TV_OFF_LABELS, tvText } from '../lib/labels';
import { NEW_HOURS, openingHoursProblem } from '../lib/opening-hours';
import { describeError, InputProblem } from '../lib/errors';
import { ApiForm } from './api-form';
import { NextChange, OpeningHoursFields } from './opening-hours';
import { isPaired, TV_BUTTONS } from './player-commands';
import { useResource } from './resource';
import { useTenant } from './tenant';
import { notifyDone, notifyFailed } from '../lib/notices';

interface Props {
  player: PlayerDetail;
  path: string;
  onChange: () => void;
}

/** When the television is on, and buttons to go against that for a while. */
export function PlayerTelevision({ player, path, onChange }: Props) {
  const { can } = useTenant();
  const { screenHours, location, tv, timezone } = player;
  const ofLocation = useLocationHours(screenHours.mode === 'location' ? location?.id : undefined);
  const hours =
    screenHours.mode === 'own'
      ? screenHours.hours
      : screenHours.mode === 'always'
        ? null
        : ofLocation;
  return (
    <section>
      <h2>Televisie</h2>
      {isPaired(player) && (
        <p>
          {tv
            ? `De tv staat ${tvText(tv)}.`
            : 'Deze player kan de tv nog niet bedienen. Werk hem bij tot versie 0.19.'}{' '}
          {hours && <NextChange hours={hours} timezone={timezone} />}
        </p>
      )}
      {can('players:manage') && (
        <>
          {isPaired(player) && tv && <TvButtons path={path} onChange={onChange} />}
          <details>
            <summary>Uren en manier van uitzetten</summary>
            <TvForm
              key={JSON.stringify([screenHours, player.tvOff])}
              {...{ player, path, onChange }}
              hasLocationHours={ofLocation === undefined ? undefined : ofLocation !== null}
            />
          </details>
        </>
      )}
    </section>
  );
}

/** Undefined while it is not known. Null for a place that is always open. */
function useLocationHours(id: string | undefined): OpeningHours | null | undefined {
  const { tenant } = useTenant();
  const location = useResource(
    useCallback(
      async () =>
        id === undefined
          ? null
          : locationSchema.parse(
              await callApi(`/locations/${encodeURIComponent(id)}`, 'GET', undefined, tenant.id),
            ).openingHours,
      [id, tenant.id],
    ),
  );
  return location.status === 'ready' ? location.data : undefined;
}

function TvButtons({ path, onChange }: Pick<Props, 'path' | 'onChange'>) {
  const { tenant } = useTenant();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function send(type: CommandType, label: string) {
    setBusy(true);
    setError(undefined);
    try {
      await callApi(`${path}/commands`, 'POST', { type }, tenant.id);
      notifyDone('Opdracht verstuurd', `${label}. Het duurt tot een halve minuut.`);
      onChange();
    } catch (cause) {
      const text = describeError(cause);
      setError(text);
      notifyFailed('Niet verstuurd', text);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="actions">
        {TV_BUTTONS.map(([type, label]) => (
          <button
            key={type}
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => void send(type, label)}
          >
            {label}
          </button>
        ))}
      </div>
      <p>
        <small>
          Tv aan en Tv uit gelden tot de zaak opent of sluit, of tot de tv naar een ander toestel
          moet.
        </small>
      </p>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

function TvForm({
  player,
  path,
  onChange,
  hasLocationHours,
}: Props & { hasLocationHours: boolean | undefined }) {
  const { tenant } = useTenant();
  const [mode, setMode] = useState<ScreenHours['mode']>(player.screenHours.mode);
  const [hours, setHours] = useState<OpeningHours>(
    player.screenHours.mode === 'own' ? player.screenHours.hours : NEW_HOURS,
  );
  const [tvOff, setTvOff] = useState<TvOff>(player.tvOff);
  return (
    <ApiForm
      done="Televisie opgeslagen"
      about={player.name}
      submitLabel="Televisie opslaan"
      onSubmit={async () => {
        const wrong = mode === 'own' ? openingHoursProblem(hours) : undefined;
        if (wrong) throw new InputProblem(wrong);
        const screenHours = mode === 'own' ? { mode, hours } : { mode };
        await callApi(path, 'PATCH', { screenHours, tvOff }, tenant.id);
        onChange();
      }}
    >
      <label>
        Wanneer staat dit scherm aan
        <select
          value={mode}
          onChange={({ target }) => setMode(target.value as ScreenHours['mode'])}
        >
          <option value="location">Volgens de openingsuren van de locatie</option>
          <option value="own">Eigen uren</option>
          <option value="always">Altijd</option>
        </select>
        {mode === 'location' && !player.location && (
          <small>Dit scherm heeft geen locatie, dus het staat altijd aan.</small>
        )}
      </label>
      {mode === 'location' && player.location && hasLocationHours === false && (
        <p>
          <Link href={`/klanten/${tenant.id}/locaties/${player.location.id}`}>
            {player.location.name}
          </Link>{' '}
          heeft nog geen openingsuren, dus het scherm staat altijd aan.
        </p>
      )}
      {mode === 'own' && <OpeningHoursFields value={hours} onChange={setHours} />}
      <label>
        Hoe gaat de tv uit
        <select value={tvOff} onChange={({ target }) => setTvOff(target.value as TvOff)}>
          {tvOffSchema.options.map((how) => (
            <option key={how} value={how}>
              {TV_OFF_LABELS[how]}
            </option>
          ))}
        </select>
        <small>
          Over de HDMI-kabel werkt alleen als HDMI-CEC aan staat in het menu van de tv. Elk merk
          noemt dat anders, zoals Anynet+, Simplink of Bravia Sync.
        </small>
      </label>
    </ApiForm>
  );
}
