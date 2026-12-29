'use client';

import type { When } from '@dsignos/contracts';
import { useState } from 'react';
import { Weekdays } from './targets';

const MIDNIGHT = '00:00';

/** What somebody starts from: every day, all day. */
export const ALWAYS: When = {
  ...{ weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: MIDNIGHT, endTime: MIDNIGHT },
  ...{ firstDate: null, lastDate: null },
};

interface Props {
  value: When;
  onChange: (changes: Partial<When>) => void;
}

/** Days, hours and dates by the clock of the screen. */
export function HoursFields({ value, onChange }: Props) {
  const { weekdays, startTime, endTime, firstDate, lastDate } = value;
  const [allDay, setAllDay] = useState(startTime === MIDNIGHT && endTime === MIDNIGHT);
  return (
    <>
      <Weekdays value={weekdays} onChange={(days) => onChange({ weekdays: days })} />
      <label className="check">
        <input
          type="checkbox"
          checked={allDay}
          onChange={({ target }) => {
            setAllDay(target.checked);
            onChange(
              target.checked
                ? { startTime: MIDNIGHT, endTime: MIDNIGHT }
                : { startTime: '17:00', endTime: '19:00' },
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
              onChange={({ target }) => onChange({ startTime: target.value })}
            />
          </label>
          <label>
            Einduur
            <input
              type="time"
              value={endTime}
              required
              onChange={({ target }) => onChange({ endTime: target.value })}
            />
            {endTime !== '' && endTime <= startTime && <small>Op de volgende dag</small>}
          </label>
        </div>
      )}
      <div className="columns even">
        <label>
          Eerste dag (mag leeg blijven)
          <input
            type="date"
            value={firstDate ?? ''}
            onChange={({ target }) => onChange({ firstDate: target.value || null })}
          />
        </label>
        <label>
          Laatste dag (mag leeg blijven)
          <input
            type="date"
            min={firstDate ?? undefined}
            value={lastDate ?? ''}
            onChange={({ target }) => onChange({ lastDate: target.value || null })}
          />
        </label>
      </div>
      <small>Elk scherm volgt de klok van zijn locatie, ook zonder internet.</small>
    </>
  );
}

/** What is wrong with these hours, or undefined. */
export function hoursProblem({ weekdays, startTime, endTime, firstDate, lastDate }: When) {
  if (weekdays.length === 0) return 'Kies minstens één dag.';
  if (!startTime || !endTime) return 'Vul een beginuur en een einduur in.';
  if (firstDate && lastDate && lastDate < firstDate) {
    return 'De laatste dag ligt voor de eerste dag.';
  }
  return undefined;
}
