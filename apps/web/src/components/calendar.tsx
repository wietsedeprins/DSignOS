'use client';

import { calendarSchema, type Player } from '@dsignos/contracts';
import { addDays, toInstant, toLocal } from '@dsignos/scheduling';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { callApi } from '../lib/api';
import { type Block, blocksOf, mondayOf } from '../lib/calendar';
import { byName, localDate, WEEKDAYS } from '../lib/labels';
import { Loaded, useResource } from './resource';
import { useTenant } from './tenant';

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const clock = (minutes: number) =>
  [Math.floor(minutes / 60), minutes % 60].map((part) => `${part}`.padStart(2, '0')).join(':');

/** Everything that is planned, per week or per day, in the timezone of the tenant. */
export function Calendar({ players }: { players: Player[] }) {
  const { tenant } = useTenant();
  const timezone = tenant.defaultTimezone;
  const today = toLocal(new Date(), timezone).slice(0, 10);
  const [view, setView] = useState<'week' | 'day'>('week');
  const [date, setDate] = useState(today);
  const [playerId, setPlayerId] = useState('');
  const first = view === 'week' ? mondayOf(date) : date;
  const count = view === 'week' ? 7 : 1;
  const days = Array.from({ length: count }, (_, index) => addDays(first, index));

  const entries = useResource(
    useCallback(async () => {
      const at = (day: string) => toInstant(`${day}T00:00`, timezone).toISOString();
      const query = new URLSearchParams({
        from: at(first),
        to: at(addDays(first, count)),
        ...(playerId && { playerId }),
      });
      return calendarSchema.parse(
        await callApi(`/schedules/calendar?${query}`, 'GET', undefined, tenant.id),
      );
    }, [tenant.id, timezone, first, count, playerId]),
  );

  return (
    <section aria-label="Kalender">
      <div className="filters">
        <label>
          Weergave
          <select
            value={view}
            onChange={({ target }) => setView(target.value === 'day' ? 'day' : 'week')}
          >
            <option value="week">Week</option>
            <option value="day">Dag</option>
          </select>
        </label>
        <label>
          Scherm
          <select value={playerId} onChange={({ target }) => setPlayerId(target.value)}>
            <option value="">Alle schermen</option>
            {byName(players, ({ name }) => name).map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Datum
          <input
            type="date"
            value={date}
            onChange={({ target }) => {
              if (target.value) setDate(target.value);
            }}
          />
        </label>
      </div>
      <div className="actions">
        <button type="button" className="secondary" onClick={() => setDate(addDays(first, -count))}>
          Vorige
        </button>
        <button type="button" className="secondary" onClick={() => setDate(today)}>
          Vandaag
        </button>
        <button type="button" className="secondary" onClick={() => setDate(addDays(first, count))}>
          Volgende
        </button>
      </div>
      <Loaded resource={entries}>
        {(all) => (
          <div className="scroll">
            <div className={`calendar ${view}`}>
              <div className="hours" aria-hidden>
                {HOURS.map((hour) => (
                  <span key={hour}>{clock(hour * 60)}</span>
                ))}
              </div>
              {days.map((day, index) => (
                <section key={day} aria-label={localDate(day)} data-today={day === today}>
                  <h3>
                    {view === 'week' && WEEKDAYS[index]?.slice(0, 2)} {localDate(day).slice(0, 5)}
                  </h3>
                  <ul>
                    {blocksOf(all, day, timezone).map((block) => (
                      <Entry
                        key={`${block.entry.scheduleId} ${block.entry.startsAt}`}
                        block={block}
                      />
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </div>
        )}
      </Loaded>
      <small>Uren in de tijdzone {timezone}.</small>
    </section>
  );
}

function Entry({ block: { entry, from, to, lane, lanes } }: { block: Block }) {
  const { tenant } = useTenant();
  const percent = (part: number) => `${part * 100}%`;
  return (
    <li
      className={entry.level}
      style={{
        top: percent(from / 1440),
        height: percent((to - from) / 1440),
        left: percent(lane / lanes),
        width: percent(1 / lanes),
      }}
    >
      <Link
        href={`/klanten/${tenant.id}/planning/${entry.scheduleId}`}
        title={`${entry.name}, ${clock(from)} tot ${clock(to)}: ${entry.content.name}`}
      >
        <strong>{entry.name}</strong> {clock(from)}–{clock(to)}
      </Link>
    </li>
  );
}
