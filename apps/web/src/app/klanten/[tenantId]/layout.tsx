'use client';

import { useParams } from 'next/navigation';
import type { ReactNode } from 'react';
import { TenantShell } from '../../../components/tenant';

export default function CustomerLayout({ children }: { children: ReactNode }) {
  const { tenantId } = useParams<{ tenantId: string }>();
  return (
    <TenantShell key={tenantId} tenantId={tenantId}>
      {children}
    </TenantShell>
  );
}
