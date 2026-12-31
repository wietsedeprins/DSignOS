'use client';

import type { OpeningHours } from '@dsignos/contracts';
import { belgianHolidays, isOpenAt, nextChange, toLocal } from '@dsignos/scheduling';
import { useEffect, useState } from 'react';
import { dayText, localDate, WEEKDAYS } from '../lib/labels';
import { DAY, type Period, toDays, toWeek } from '../lib/opening-hours';

const MAX_PERIODS = 4;
const MAX_EXCEPTIONS = 100;

interface Props {
  value: OpeningHours;
  onChange: (value: OpeningHours) => void;
}

/** The hours of a week, the public holidays, and days that differ. */
export function OpeningHoursFields({ value, onChange }: Props) {
  const { holidays, exceptions } = value;
  // Apart from the value, or a row would jump to another place while somebody types its hours.
  const [days, setDays] = useState(() => toDays(value));
  const change = (changes: Partial<OpeningHours>) => onChange({ ...value, ...changes });
  const changeDays = (next: Period[][]) => {
    setDays(next);
    change({ week: toWeek(next) });
  };
  const changeException = (index: number, changes: Partial<OpeningHours['exceptions'][number]>) =>
    change({
      exceptions: exceptions.map((it, at) => (at === index ? { ...it, ...changes } : it)),
    });
  const year = new Date().getFullYear();
  return (
    <>
      <div className="opening">
        {WEEKDAYS.map((label, index) => (
          <Periods
            key={label}
            label={`${label.charAt(0).toUpperCase()}${label.slice(1)}`}
            value={days[index] ?? []}
            onChange={(periods) => changeDays(days.map((it, at) => (at === index ? periods : it)))}
          />
        ))}
      </div>
      <button
        type="button"
        className="secondary"
        onClick={() => changeDays(days.map(() => days[0] ?? []))}
      >
        Alle dagen zoals maandag
      </button>
      <label>
        Op een Belgische feestdag
        <select
          value={holidays}
          onChange={({ target }) => change({ holidays: target.value as OpeningHours['holidays'] })}
        >
          <option value="usual">Open zoals op een gewone dag</option>
          <option value="closed">Gesloten</option>
        </select>
      </label>
      <details>
        <summary>Welke feestdagen in {year}</summary>
        <ul>
          {belgianHolidays(year).map(({ date, name }) => (
            <li key={date}>
              {name}: {dayText(date)}
            </li>
          ))}
        </ul>
      </details>
      <fieldset>
        <legend>Uitzonderingen</legend>
        <small>Bijvoorbeeld een vakantie, of een avond waarop je langer open bent.</small>
        {exceptions.map((exception, index) => (
          <div
            key={index}
            className="exception"
            role="group"
            aria-label={`Uitzondering ${index + 1}`}
          >
            <label>
              Naam (mag leeg blijven)
              <input
                value={exception.name}
                maxLength={120}
                onChange={({ target }) => changeException(index, { name: target.value })}
              />
            </label>
            <div className="columns even">
              <label>
                Eerste dag
                <input
                  type="date"
                  required
                  value={exception.firstDate}
                  onChange={({ target }) =>
                    changeException(index, {
                      firstDate: target.value,
                      // Most exceptions are one day.
                      ...((exception.lastDate === '' ||
                        exception.lastDate === exception.firstDate) && { lastDate: target.value }),
                    })
                  }
                />
              </label>
              <label>
                Laatste dag
                <input
                  type="date"
                  required
                  min={exception.firstDate || undefined}
                  value={exception.lastDate}
                  onChange={({ target }) => changeException(index, { lastDate: target.value })}
                />
              </label>
            </div>
            <Periods
              label="Open"
              value={exception.periods}
              onChange={(periods) => changeException(index, { periods })}
            />
            <button
              type="button"
              className="secondary"
              onClick={() => change({ exceptions: exceptions.filter((_, at) => at !== index) })}
            >
              Uitzondering verwijderen
            </button>
          </div>
        ))}
        {exceptions.length < MAX_EXCEPTIONS && (
          <button
            type="button"
            className="secondary"
            onClick={() =>
              change({
                exceptions: [...exceptions, { name: '', firstDate: '', lastDate: '', periods: [] }],
              })
            }
          >
            Uitzondering toevoegen
          </button>
        )}
      </fieldset>
    </>
  );
}

interface PeriodsProps {
  label: string;
  value: Period[];
  onChange: (value: Period[]) => void;
}

/** From nothing, which is closed, to a few parts of a day. */
function Periods({ label, value, onChange }: PeriodsProps) {
  const change = (index: number, changes: Partial<Period>) =>
    onChange(value.map((it, at) => (at === index ? { ...it, ...changes } : it)));
  return (
    <div className="opening-day" role="group" aria-label={label}>
      <strong>{label}</strong>
      <div>
        {value.length === 0 && <span>Gesloten</span>}
        {value.map(({ startTime, endTime }, index) => (
          <div key={index} className="inline">
            <input
              type="time"
              aria-label="Van"
              required
              value={startTime}
              onChange={({ target }) => change(index, { startTime: target.value })}
            />
            tot
            <input
              type="time"
              aria-label="Tot"
              required
              value={endTime}
              onChange={({ target }) => change(index, { endTime: target.value })}
            />
            <button
              type="button"
              className="secondary"
              aria-label={`${label}: periode ${index + 1} verwijderen`}
              onClick={() => onChange(value.filter((_, at) => at !== index))}
            >
              ×
            </button>
            {endTime !== '' && endTime <= startTime && <small>op de volgende dag</small>}
          </div>
        ))}
        {value.length < MAX_PERIODS && (
          <button
            type="button"
            className="secondary"
            onClick={() =>
              onChange([
                ...value,
                value.length === 0 ? DAY : { startTime: '18:00', endTime: '22:00' },
              ])
            }
          >
            {value.length === 0 ? 'Openen' : 'Uren toevoegen'}
          </button>
        )}
      </div>
    </div>
  );
}

interface NextChangeProps {
  hours: OpeningHours;
  timezone: string;
}

/** By the clock of the place. */
export function NextChange({ hours, timezone }: NextChangeProps) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const next = nextChange(hours, timezone, now);
  const isOpen = isOpenAt(hours, timezone, now);
  if (!next) return isOpen ? 'De uren zeggen: altijd aan.' : 'De uren zeggen: het hele jaar uit.';
  const [date = '', time] = toLocal(next, timezone).split('T');
  return `Gaat volgens de uren ${isOpen ? 'uit' : 'aan'} op ${localDate(date)} om ${time}.`;
}
