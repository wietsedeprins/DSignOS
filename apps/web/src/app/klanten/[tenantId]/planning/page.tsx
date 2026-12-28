'use client';

import { pageSchema, playerSchema, type Schedule, scheduleSchema } from '@dsignos/contracts';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { Calendar } from '../../../../components/calendar';
import { ConfirmButton } from '../../../../components/confirm-button';
import { Loaded, useResource } from '../../../../components/resource';
import { useTenant } from '../../../../components/tenant';
import { callApi, fetchAll } from '../../../../lib/api';
import { byName, PRIORITY_LABELS, scheduleText } from '../../../../lib/labels';

const schedulePages = pageSchema(scheduleSchema);
const playerPages = pageSchema(playerSchema);

export default function PlanningPage() {
  const { tenant, can } = useTenant();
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

interface TableProps {
  schedules: Schedule[];
  onChange: () => void;
}

function ScheduleTable({ schedules, onChange }: TableProps) {
  const { tenant, can } = useTenant();
  if (schedules.length === 0) return <p>Er is nog niets gepland.</p>;
  // What still plays goes first, and an emergency before everything else.
  const rank = ({ finished, level }: Schedule) => (finished ? 2 : level === 'emergency' ? 0 : 1);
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
                  <strong className="problem">noodmelding</strong>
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
  if (finished || (emergency && !can('emergency:manage'))) return null;
  return (
    <ConfirmButton
      harmless={enabled || !emergency}
      label={enabled ? 'Uitschakelen' : 'Inschakelen'}
      question={
        enabled
          ? `${name} uitschakelen? Je kunt dit later weer inschakelen.`
          : `${name} inschakelen${emergency ? '? Dit neemt de gekozen schermen over.' : '?'}`
      }
      confirmLabel={enabled ? 'Ja, uitschakelen' : 'Ja, inschakelen'}
      onConfirm={async () => {
        await callApi(`/schedules/${id}`, 'PATCH', { enabled: !enabled }, tenant.id);
        onChange();
      }}
    />
  );
}
