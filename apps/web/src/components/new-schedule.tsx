'use client';

import type { ScheduleLevel } from '@dsignos/contracts';
import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { callApi } from '../lib/api';
import { EmergencyTemplates, type ReadyMessage } from './emergency-templates';
import { ScheduleForm } from './schedule-form';
import { useTenant } from './tenant';

export function NewSchedule({ title, level }: { title: string; level: ScheduleLevel }) {
  const { tenant, can } = useTenant();
  const router = useRouter();
  const [message, setMessage] = useState<ReadyMessage>();
  const list = `/klanten/${tenant.id}/planning`;
  if (!can(level === 'emergency' ? 'emergency:manage' : 'schedules:manage')) {
    return <p role="alert">Je rol laat dit niet toe.</p>;
  }
  return (
    <>
      <p>
        <Link href={list}>Terug naar planning</Link>
      </p>
      <h1>{title}</h1>
      {level === 'emergency' && can('content:manage') && (
        <EmergencyTemplates chosen={message} onChoose={setMessage} />
      )}
      <div className="narrow">
        <ScheduleForm
          // Another message starts the form again, with that message filled in.
          key={message?.content.id}
          level={level}
          {...(message && { start: message })}
          onSave={async (body) => {
            await callApi('/schedules', 'POST', body, tenant.id);
            router.push(list);
          }}
        />
      </div>
    </>
  );
}
