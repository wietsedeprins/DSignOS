'use client';

import type { Feature } from '@dsignos/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { FEATURE_LABELS } from '../lib/labels';
import { useTenant } from './tenant';

/** Says that the subscription does not include something. Shows nothing when it does. */
export function NotInPlan({ feature }: { feature: Feature }) {
  const { tenant, has, can } = useTenant();
  if (has(feature)) return null;
  return (
    <p role="note">
      <strong>{FEATURE_LABELS[feature]}</strong> zit niet in je abonnement.{' '}
      {feature === 'assistants'
        ? 'Sleutels die er al zijn, werken nu niet.'
        : 'Wat er al is, blijft gewoon spelen en kun je verwijderen.'}{' '}
      {can('billing:read') && (
        <Link href={`/klanten/${tenant.id}/facturatie`}>Bekijk je abonnement</Link>
      )}
    </p>
  );
}

/** For what adds or changes something: that, or an explanation. */
export function IfInPlan({ feature, children }: { feature: Feature; children: ReactNode }) {
  return useTenant().has(feature) ? children : <NotInPlan feature={feature} />;
}
