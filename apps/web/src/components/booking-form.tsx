'use client';

import {
  type AdPlacement,
  type Booking,
  type Player,
  type SaveBooking,
  type ScreenGroup,
} from '@dsignos/contracts';
import { addDays, toLocal } from '@dsignos/scheduling';
import { useState } from 'react';
import { byName, ORIENTATION_LABELS } from '../lib/labels';
import { ApiForm } from './api-form';
import { Targets, Weekdays } from './targets';
import { useTenant } from './tenant';
import { TimezoneSelect } from './timezone-select';
import { InputProblem } from '../lib/errors';

const MIDNIGHT = '00:00';

/** What can be booked. */
export interface Inventory {
  placements: AdPlacement[];
  players: Player[];
  groups: ScreenGroup[];
}

interface Props {
  inventory: Inventory;
  /** The booking to change, or nothing for a new one. */
  booking?: Booking;
  onSave: (body: SaveBooking) => Promise<void>;
}

function fieldsOf(booking: Booking): SaveBooking {
  const { placement, targets, timezone, firstDate, lastDate, weekdays } = booking;
  const { startTime, endTime, maxPlays, maxPlaysPerDay } = booking;
  return {
    ...{ timezone, firstDate, lastDate, weekdays, startTime, endTime, maxPlays, maxPlaysPerDay },
    placementId: placement.id,
    targets: targets.map(({ type, id }) => ({ type, id })),
  };
}

function emptyFields(timezone: string, placements: AdPlacement[]): SaveBooking {
  const today = toLocal(new Date(), timezone).slice(0, 10);
  return {
    placementId: (placements.length === 1 && placements[0]?.id) || '',
    ...{ targets: [], timezone, firstDate: today, lastDate: addDays(today, 29) },
    ...{ weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: MIDNIGHT, endTime: MIDNIGHT },
    ...{ maxPlays: null, maxPlaysPerDay: null },
  };
}

export function BookingForm({ inventory, booking, onSave }: Props) {
  const { tenant } = useTenant();
  const { placements, players, groups } = inventory;
  const [fields, setFields] = useState(() =>
    booking ? fieldsOf(booking) : emptyFields(tenant.defaultTimezone, placements),
  );
  const [allDay, setAllDay] = useState(
    fields.startTime === MIDNIGHT && fields.endTime === MIDNIGHT,
  );
  const change = (changes: Partial<SaveBooking>) => {
    setFields((current) => ({ ...current, ...changes }));
  };
  const { startTime, endTime } = fields;

  async function submit() {
    if (fields.targets.length === 0)
      throw new InputProblem('Kies minstens één scherm of schermgroep.', 'screens');
    if (fields.weekdays.length === 0) throw new InputProblem('Kies minstens één dag.', 'when');
    await onSave(fields);
  }

  return (
    <ApiForm
      done={booking ? 'Boeking opgeslagen' : 'Boeking toegevoegd'}
      submitLabel={booking ? 'Boeking opslaan' : 'Boeking toevoegen'}
      errors={{
        400: 'Controleer de datums. Een boeking kan hoogstens een jaar duren.',
        403: 'Na goedkeuring kan alleen een eigenaar of beheerder een boeking wijzigen.',
      }}
      onSubmit={submit}
    >
      <label>
        Reclameplaats
        <select
          value={fields.placementId}
          required
          onChange={({ target }) => change({ placementId: target.value })}
        >
          <option value="" disabled>
            Kies een reclameplaats
          </option>
          {byName(placements, ({ name }) => name).map(({ id, name, orientation, durationMs }) => (
            <option key={id} value={id}>
              {name} ({ORIENTATION_LABELS[orientation]}, {durationMs / 1000} s)
            </option>
          ))}
        </select>
      </label>
      <fieldset data-field="screens">
        <legend>Op welke schermen</legend>
        <Targets
          players={players}
          groups={groups}
          value={fields.targets}
          onChange={(targets) => change({ targets })}
        />
      </fieldset>
      <fieldset data-field="when">
        <legend>Wanneer</legend>
        <div className="columns even">
          <label>
            Eerste dag
            <input
              type="date"
              value={fields.firstDate}
              required
              onChange={({ target }) => change({ firstDate: target.value })}
            />
          </label>
          <label>
            Laatste dag
            <input
              type="date"
              min={fields.firstDate}
              value={fields.lastDate}
              required
              onChange={({ target }) => change({ lastDate: target.value })}
            />
          </label>
        </div>
        <Weekdays value={fields.weekdays} onChange={(weekdays) => change({ weekdays })} />
        <label className="check">
          <input
            type="checkbox"
            checked={allDay}
            onChange={({ target }) => {
              setAllDay(target.checked);
              change(
                target.checked
                  ? { startTime: MIDNIGHT, endTime: MIDNIGHT }
                  : { startTime: '09:00', endTime: '17:00' },
              );
            }}
          />
          De hele dag
        </label>
        {!allDay && (
          <div className="columns even">
            <label>
              Beginuur
              <input
                type="time"
                value={startTime}
                required
                onChange={({ target }) => change({ startTime: target.value })}
              />
            </label>
            <label>
              Einduur
              <input
                type="time"
                value={endTime}
                required
                onChange={({ target }) => change({ endTime: target.value })}
              />
              {endTime !== '' && endTime <= startTime && <small>Op de volgende dag</small>}
            </label>
          </div>
        )}
        <label>
          Tijdzone
          <TimezoneSelect
            name="timezone"
            value={fields.timezone}
            onChange={(timezone) => change({ timezone })}
          />
        </label>
      </fieldset>
      <fieldset>
        <legend>Hoe vaak</legend>
        <Maximum
          label="Hoogstens in totaal, op alle schermen samen (mag leeg blijven)"
          hint="DSignOS verdeelt dit over de schermen en spreidt het over de hele periode."
          value={fields.maxPlays}
          onChange={(maxPlays) => change({ maxPlays })}
        />
        <Maximum
          label="Hoogstens per dag, op elk scherm (mag leeg blijven)"
          value={fields.maxPlaysPerDay}
          onChange={(maxPlaysPerDay) => change({ maxPlaysPerDay })}
        />
      </fieldset>
    </ApiForm>
  );
}

interface MaximumProps {
  label: string;
  hint?: string;
  value: number | null;
  onChange: (value: number | null) => void;
}

function Maximum({ label, hint, value, onChange }: MaximumProps) {
  return (
    <label>
      {label}
      <input
        type="number"
        min={1}
        value={value ?? ''}
        onChange={({ target }) => onChange(target.value === '' ? null : target.valueAsNumber)}
      />
      {hint && <small>{hint}</small>}
    </label>
  );
}
