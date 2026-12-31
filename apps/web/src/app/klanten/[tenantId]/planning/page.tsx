'use client';

import { pageSchema, playerSchema, type Schedule, scheduleSchema } from '@dsignos/contracts';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { Calendar } from '../../../../components/calendar';
import { ConfirmButton } from '../../../../components/confirm-button';
import { Loaded, useResource } from '../../../../components/resource';
import { useTenant } from '../../../../components/tenant';
import { callApi, fetchAll } from '../../../../lib/api';
import {
  byName,
  dateTime,
  LEVEL_LABELS,
  PRIORITY_LABELS,
  scheduleText,
} from '../../../../lib/labels';

const schedulePages = pageSchema(scheduleSchema);
const playerPages = pageSchema(playerSchema);

export default function PlanningPage() {
  const { tenant, can, has } = useTenant();
  const base = `/klanten/${tenant.id}/planning`;
  const [version, setVersion] = useState(0);
  const planning = useResource(
    useCallback(
      () =>
        Promise.all([
          fetchAll('/schedules', schedulePages, tenant.id),
          fetchAll('/players', playerPages, tenant.id),
        ]),
      [tenant.id],
    ),
  );
  return (
    <>
      <div className="heading">
        <h1>Planning</h1>
        <div className="actions">
          <Link href={`${base}/standaard`}>Standaardinhoud</Link>
          <Link href={`${base}/momenten`}>Volume en tv-ingang</Link>
          <Link href={`${base}/knoppen`}>Knoppen en sensoren</Link>
          {can('schedules:manage') && has('takeovers') && (
            <Link className="button secondary" href={`${base}/overnemen`}>
              Schermen overnemen
            </Link>
          )}
          {can('emergency:manage') && (
            <Link className="button alarm" href={`${base}/noodmelding`}>
              Noodmelding
            </Link>
          )}
          {can('schedules:manage') && (
            <Link className="button" href={`${base}/nieuw`}>
              Inplannen
            </Link>
          )}
        </div>
      </div>
      <Loaded resource={planning}>
        {([schedules, players]) => (
          <>
            <Takeovers
              schedules={schedules}
              onChange={() => {
                planning.reload();
                setVersion((current) => current + 1);
              }}
            />
            <Calendar
              // Loads again after a schedule was switched on or off.
              key={version}
              players={players}
            />
            <h2>Alle planningen</h2>
            <ScheduleTable
              schedules={schedules}
              onChange={() => {
                planning.reload();
                setVersion((current) => current + 1);
              }}
            />
          </>
        )}
      </Loaded>
    </>
  );
}

/** What goes on now, with a way to end it. */
function Takeovers({ schedules, onChange }: TableProps) {
  const { tenant, can } = useTenant();
  const now = new Date().toISOString();
  const running = schedules.filter(
    ({ level, enabled, finished, startsAt }) =>
      level === 'takeover' && enabled && !finished && startsAt <= now,
  );
  return running.map(({ id, content, targets, endsAt }) => (
    <div key={id} className="banner" role="status">
      <p>
        “{content.name}” neemt nu {targets.map(({ name }) => name).join(', ')} over,{' '}
        {endsAt === null ? 'tot iemand het stopt' : `tot ${dateTime(endsAt)}`}.
      </p>
      {can('schedules:manage') && (
        <ConfirmButton
          done="Overname gestopt"
          about={content.name}
          harmless
          label="Stoppen"
          question="Deze schermen weer de planning laten volgen?"
          confirmLabel="Ja, stoppen"
          onConfirm={async () => {
            await callApi(`/schedules/${id}`, 'PATCH', { enabled: false }, tenant.id);
            onChange();
          }}
        />
      )}
    </div>
  ));
}

interface TableProps {
  schedules: Schedule[];
  onChange: () => void;
}

function ScheduleTable({ schedules, onChange }: TableProps) {
  const { tenant, can } = useTenant();
  if (schedules.length === 0) return <p>Er is nog niets gepland.</p>;
  // What still plays goes first, and an emergency before everything else.
  const levels = ['emergency', 'takeover', 'scheduled'];
  const rank = ({ finished, level }: Schedule) => (finished ? 3 : levels.indexOf(level));
  const sorted = byName(schedules, ({ name }) => name).sort((a, b) => rank(a) - rank(b));
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">Naam</th>
            <th scope="col">Inhoud</th>
            <th scope="col">Schermen</th>
            <th scope="col">Voorrang</th>
            {can('schedules:manage') && <th scope="col">Aan of uit</th>}
          </tr>
        </thead>
        <tbody>
          {sorted.map((schedule) => (
            <tr key={schedule.id}>
              <td>
                <Link href={`/klanten/${tenant.id}/planning/${schedule.id}`}>{schedule.name}</Link>
                <small>{scheduleText(schedule)}</small>
                {schedule.finished ? (
                  <small>voorbij</small>
                ) : (
                  !schedule.enabled && <small>uitgeschakeld</small>
                )}
              </td>
              <td>{schedule.content.name}</td>
              <td>{schedule.targets.map(({ name }) => name).join(', ') || 'Geen'}</td>
              <td>
                {schedule.level === 'emergency' ? (
                  <strong className="problem">{LEVEL_LABELS.emergency}</strong>
                ) : schedule.level === 'takeover' ? (
                  <strong>{LEVEL_LABELS.takeover}</strong>
                ) : (
                  PRIORITY_LABELS[schedule.priority]
                )}
              </td>
              {can('schedules:manage') && (
                <td>
                  <Switch schedule={schedule} onChange={onChange} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Switch({ schedule, onChange }: { schedule: Schedule; onChange: () => void }) {
  const { tenant, can } = useTenant();
  const { id, name, enabled, level, finished } = schedule;
  const emergency = level === 'emergency';
  const takesOver = level !== 'scheduled';
  if (finished || (emergency && !can('emergency:manage'))) return null;
  return (
    <ConfirmButton
      done={enabled ? 'Uitgeschakeld' : 'Ingeschakeld'}
      about={name}
      harmless={enabled || !emergency}
      label={enabled ? 'Uitschakelen' : 'Inschakelen'}
      question={
        enabled
          ? `${name} uitschakelen? Je kunt dit later weer inschakelen.`
          : `${name} inschakelen${takesOver ? '? Dit neemt de gekozen schermen over.' : '?'}`
      }
      confirmLabel={enabled ? 'Ja, uitschakelen' : 'Ja, inschakelen'}
      onConfirm={async () => {
        await callApi(`/schedules/${id}`, 'PATCH', { enabled: !enabled }, tenant.id);
        onChange();
      }}
    />
  );
}
