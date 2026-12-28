'use client';

import type { ScheduleLevel } from '@dsignos/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { callApi } from '../lib/api';
import { ScheduleForm } from './schedule-form';
import { useTenant } from './tenant';

export function NewSchedule({ title, level }: { title: string; level: ScheduleLevel }) {
  const { tenant, can } = useTenant();
  const router = useRouter();
  const list = `/klanten/${tenant.id}/planning`;
  if (!can(level === 'emergency' ? 'emergency:manage' : 'schedules:manage')) {
    return <p role="alert">Je rol laat dit niet toe.</p>;
  }
  return (
    <div className="narrow">
      <p>
        <Link href={list}>Terug naar planning</Link>
      </p>
      <h1>{title}</h1>
      <ScheduleForm
        level={level}
        onSave={async (body) => {
          await callApi('/schedules', 'POST', body, tenant.id);
          router.push(list);
        }}
      />
    </div>
  );
}
