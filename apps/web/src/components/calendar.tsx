'use client';

import { calendarSchema, type Player } from '@dsignos/contracts';
import { addDays, toInstant, toLocal } from '@dsignos/scheduling';
import Link from 'next/link';
import { type CSSProperties, useCallback, useState } from 'react';
import { callApi } from '../lib/api';
import { type Block, blocksOf, clock, hoursFor, mondayOf } from '../lib/calendar';
import { byName, localDate, WEEKDAYS } from '../lib/labels';
import { Icon } from './icon';
import { Loaded, useResource } from './resource';
import { useTenant } from './tenant';

/** Enough to tell what is planned apart. The same schedule has the same colour all week. */
const TONES = 4;

/** Everything that is planned, per week or per day, in the timezone of the tenant. */
export function Calendar({ players }: { players: Player[] }) {
  const { tenant } = useTenant();
  const timezone = tenant.defaultTimezone;
  const now = toLocal(new Date(), timezone);
  const today = now.slice(0, 10);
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
      <div className="toolbar">
        <div className="actions period">
          <button
            type="button"
            className="secondary"
            aria-label="Vorige"
            onClick={() => setDate(addDays(first, -count))}
          >
            <Icon name="left" />
          </button>
          <button type="button" className="secondary" onClick={() => setDate(today)}>
            Vandaag
          </button>
          <button
            type="button"
            className="secondary"
            aria-label="Volgende"
            onClick={() => setDate(addDays(first, count))}
          >
            <Icon name="right" />
          </button>
          <strong role="status">{periodLabel(first, count)}</strong>
        </div>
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
      </div>
      <Loaded resource={entries}>
        {(all) => {
          const drawn = days.map((day) => blocksOf(all, day, timezone));
          const { first: from, last: to } = hoursFor(drawn.flat());
          const ids = [...new Set(all.map(({ scheduleId }) => scheduleId))].sort();
          const minutes = Number(now.slice(11, 13)) * 60 + Number(now.slice(14, 16));
          const place = (minute: number) => (minute / 60 - from) / (to - from);
          return (
            <div className="scroll">
              <div className={`calendar ${view}`} style={{ '--count': to - from } as CSSProperties}>
                <div className="hours" aria-hidden>
                  {Array.from({ length: to - from }, (_, hour) => (
                    <span key={hour}>{clock((from + hour) * 60)}</span>
                  ))}
                </div>
                {days.map((day, index) => (
                  <section key={day} aria-label={localDate(day)} data-today={day === today}>
                    <h3>
                      {view === 'week' && WEEKDAYS[index]?.slice(0, 2)} {localDate(day).slice(0, 5)}
                    </h3>
                    <ul>
                      {drawn[index]?.map((block) => (
                        <Entry
                          key={`${block.entry.scheduleId} ${block.entry.startsAt}`}
                          block={block}
                          tone={ids.indexOf(block.entry.scheduleId) % TONES}
                          place={place}
                        />
                      ))}
                    </ul>
                    {day === today && place(minutes) >= 0 && place(minutes) < 1 && (
                      <div className="moment" style={{ '--at': place(minutes) } as CSSProperties} />
                    )}
                  </section>
                ))}
              </div>
            </div>
          );
        }}
      </Loaded>
      <small>Uren in de tijdzone {timezone}.</small>
    </section>
  );
}

/** "28 december – 3 januari 2027", or one day. */
function periodLabel(first: string, count: number): string {
  const at = (date: string) => new Date(`${date}T00:00:00Z`);
  const format = new Intl.DateTimeFormat('nl-BE', { dateStyle: 'long', timeZone: 'UTC' });
  return count === 1
    ? format.format(at(first))
    : format.formatRange(at(first), at(addDays(first, count - 1)));
}

interface EntryProps {
  block: Block;
  tone: number;
  /** Where a minute of the day is, from 0 at the top to 1. */
  place: (minute: number) => number;
}

function Entry({ block: { entry, from, to, lane, lanes }, tone, place }: EntryProps) {
  const { tenant } = useTenant();
  const percent = (part: number) => `${part * 100}%`;
  return (
    <li
      className={entry.level}
      data-tone={tone}
      style={{
        top: percent(place(from)),
        height: percent(place(to) - place(from)),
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
