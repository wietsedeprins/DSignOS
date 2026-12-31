'use client';

import { type Schedule, scheduleDetailSchema } from '@dsignos/contracts';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback } from 'react';
import { ConfirmButton } from '../../../../../components/confirm-button';
import { Loaded, useResource } from '../../../../../components/resource';
import { ScheduleForm, Warnings } from '../../../../../components/schedule-form';
import { useTenant } from '../../../../../components/tenant';
import { callApi } from '../../../../../lib/api';
import { LEVEL_LABELS, PRIORITY_LABELS, scheduleText } from '../../../../../lib/labels';

export default function SchedulePage() {
  const { scheduleId } = useParams<{ scheduleId: string }>();
  return <ScheduleScreen key={scheduleId} scheduleId={scheduleId} />;
}

function ScheduleScreen({ scheduleId }: { scheduleId: string }) {
  const { tenant, can } = useTenant();
  const router = useRouter();
  const path = `/schedules/${encodeURIComponent(scheduleId)}`;
  const list = `/klanten/${tenant.id}/planning`;
  const resource = useResource(
    useCallback(
      async () => scheduleDetailSchema.parse(await callApi(path, 'GET', undefined, tenant.id)),
      [path, tenant.id],
    ),
  );
  return (
    <div className="narrow">
      <p>
        <Link href={list}>Terug naar planning</Link>
      </p>
      {/* 400: the address of this page does not hold a valid id. */}
      <Loaded resource={resource} errors={{ 400: 'Deze planning bestaat niet.' }}>
        {(schedule) => {
          const emergency = schedule.level === 'emergency';
          const manage = can('schedules:manage') && (!emergency || can('emergency:manage'));
          return (
            <>
              <h1>{schedule.name}</h1>
              <Facts schedule={schedule} />
              <Warnings warnings={schedule.warnings} />
              {manage && (
                <>
                  <h2>Wijzigen</h2>
                  <ScheduleForm
                    schedule={schedule}
                    onSave={async (body) => {
                      await callApi(path, 'PATCH', body, tenant.id);
                      router.push(list);
                    }}
                  />
                  <hr />
                  <ConfirmButton
                    done="Planning verwijderd"
                    about={schedule.name}
                    label="Planning verwijderen"
                    question={`${schedule.name} definitief verwijderen? De inhoud zelf blijft bestaan.`}
                    confirmLabel="Ja, verwijderen"
                    onConfirm={async () => {
                      await callApi(path, 'DELETE', undefined, tenant.id);
                      router.push(list);
                    }}
                  />
                </>
              )}
            </>
          );
        }}
      </Loaded>
    </div>
  );
}

function Facts({ schedule }: { schedule: Schedule }) {
  return (
    <dl>
      <dt>Wanneer</dt>
      <dd>{scheduleText(schedule)}</dd>
      <dt>Inhoud</dt>
      <dd>{schedule.content.name}</dd>
      <dt>Schermen</dt>
      <dd>{schedule.targets.map(({ name }) => name).join(', ') || 'Geen'}</dd>
      <dt>Voorrang</dt>
      <dd>
        {schedule.level === 'scheduled'
          ? PRIORITY_LABELS[schedule.priority]
          : LEVEL_LABELS[schedule.level]}
      </dd>
      <dt>Ingeschakeld</dt>
      <dd>{schedule.enabled ? 'ja' : 'nee'}</dd>
    </dl>
  );
}
