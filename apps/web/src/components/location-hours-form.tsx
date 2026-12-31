'use client';

import type { Location, NightHours, OpeningHours } from '@dsignos/contracts';
import { useState } from 'react';
import { NEW_HOURS, openingHoursProblem } from '../lib/opening-hours';
import { ApiForm } from './api-form';
import { NextChange, OpeningHoursFields } from './opening-hours';

const NIGHT: NightHours = { startTime: '02:00', endTime: '06:00' };
const RESTART = '05:00';

interface Props {
  location: Location;
  onSave: (body: Pick<Location, 'openingHours' | 'downloadHours' | 'restartAt'>) => Promise<void>;
}

/** When the televisions of a place are on, and what its players do at night. */
export function LocationHoursForm({ location, onSave }: Props) {
  const [hours, setHours] = useState<OpeningHours | null>(location.openingHours);
  const [night, setNight] = useState<NightHours | null>(location.downloadHours);
  const [restartAt, setRestartAt] = useState<string | null>(location.restartAt);
  const [problem, setProblem] = useState<string>();
  const [saved, setSaved] = useState(false);
  return (
    <ApiForm
      submitLabel="Uren opslaan"
      onSubmit={async () => {
        setSaved(false);
        const wrong =
          (hours && openingHoursProblem(hours)) ??
          (night && night.startTime === night.endTime
            ? 'Het downloaden moet op een ander uur stoppen dan het begint.'
            : undefined);
        setProblem(wrong);
        if (wrong) return;
        await onSave({ openingHours: hours, downloadHours: night, restartAt });
        setSaved(true);
      }}
    >
      <label className="check">
        <input
          type="checkbox"
          checked={hours !== null}
          onChange={({ target }) =>
            setHours(target.checked ? (location.openingHours ?? NEW_HOURS) : null)
          }
        />
        De schermen gaan aan en uit volgens de openingsuren
      </label>
      {hours ? (
        <OpeningHoursFields value={hours} onChange={setHours} />
      ) : (
        <p>Zonder openingsuren staan de schermen altijd aan.</p>
      )}
      {location.openingHours && (
        <p>
          Nu bewaard: <NextChange hours={location.openingHours} timezone={location.timezone} />
        </p>
      )}
      <fieldset>
        <legend>Voor de nacht</legend>
        <label className="check">
          <input
            type="checkbox"
            checked={night !== null}
            onChange={({ target }) => setNight(target.checked ? NIGHT : null)}
          />
          Nieuwe foto’s en video’s alleen ’s nachts downloaden
        </label>
        {night && (
          <>
            <div className="columns even">
              <label>
                Downloaden vanaf
                <input
                  type="time"
                  required
                  value={night.startTime}
                  onChange={({ target }) => setNight({ ...night, startTime: target.value })}
                />
              </label>
              <label>
                Downloaden tot
                <input
                  type="time"
                  required
                  value={night.endTime}
                  onChange={({ target }) => setNight({ ...night, endTime: target.value })}
                />
              </label>
            </div>
            <small>
              Zo blijft je internet overdag vrij. Een nieuwe planning met nieuwe bestanden start dus
              pas de volgende dag. Een noodmelding wacht nooit. Met “Inhoud vernieuwen” bij een
              player haal je alles meteen op.
            </small>
          </>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={restartAt !== null}
            onChange={({ target }) => setRestartAt(target.checked ? RESTART : null)}
          />
          De players elke dag herstarten
        </label>
        {restartAt !== null && (
          <label>
            Herstarten om
            <input
              type="time"
              required
              value={restartAt}
              onChange={({ target }) => setRestartAt(target.value)}
            />
          </label>
        )}
      </fieldset>
      {problem && <p role="alert">{problem}</p>}
      {saved && <p role="status">Opgeslagen.</p>}
    </ApiForm>
  );
}
