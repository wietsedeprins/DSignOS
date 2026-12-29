'use client';

import type { Permission } from '@dsignos/contracts';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, type ReactNode, useCallback, useContext, useEffect } from 'react';
import { callApi } from '../lib/api';
import { openTenant, type TenantAccess } from '../lib/tenant-access';
import { AiAccess } from './ai';
import { ConfirmButton } from './confirm-button';
import { Loaded, useResource } from './resource';
import { useSession } from './session';
import { SupportForm } from './support-form';

interface TenantValue extends TenantAccess {
  can: (permission: Permission) => boolean;
  reload: () => void;
}

const TenantContext = createContext<TenantValue | null>(null);

export function useTenant(): TenantValue {
  const tenant = useContext(TenantContext);
  if (!tenant) throw new Error('useTenant needs a TenantShell around it');
  return tenant;
}

/** Opens one customer. Give it the tenant id as key, so no data of another customer stays behind. */
export function TenantShell({ tenantId, children }: { tenantId: string; children: ReactNode }) {
  const { me } = useSession();
  const resource = useResource(useCallback(() => openTenant(me, tenantId), [me, tenantId]));
  const { reload } = resource;
  const expiresAt = resource.status === 'ready' ? resource.data?.support?.expiresAt : undefined;

  useEffect(() => {
    if (!expiresAt) return;
    const timer = setTimeout(reload, Date.parse(expiresAt) - Date.now() + 1_000);
    return () => clearTimeout(timer);
  }, [expiresAt, reload]);

  return (
    <Loaded
      resource={resource}
      errors={{ 403: 'Deze organisatie is niet actief, of je hebt er geen toegang toe.' }}
    >
      {(access) =>
        access ? (
          <TenantContext
            value={{ ...access, reload, can: (needed) => access.permissions.includes(needed) }}
          >
            {access.support && <SupportBanner support={access.support} onEnd={reload} />}
            <p className="eyebrow">{access.tenant.name}</p>
            <TenantNav />
            <AiAccess tenantId={tenantId} allowed={access.permissions.includes('content:manage')}>
              {children}
            </AiAccess>
          </TenantContext>
        ) : (
          <SupportForm tenantId={tenantId} onStarted={reload} />
        )
      }
    </Loaded>
  );
}

function SupportBanner({
  support,
  onEnd,
}: {
  support: NonNullable<TenantAccess['support']>;
  onEnd: () => void;
}) {
  const until = new Date(support.expiresAt).toLocaleTimeString('nl-BE', { timeStyle: 'short' });
  return (
    <aside className="banner" aria-label="Supportmodus">
      <p>
        <strong>Supportmodus tot {until}.</strong> Wat je bekijkt en wijzigt, komt in het auditlog
        van de klant. Reden: {support.reason}
      </p>
      <ConfirmButton
        label="Supportmodus beëindigen"
        question="Supportmodus nu beëindigen?"
        confirmLabel="Ja, beëindigen"
        onConfirm={async () => {
          await callApi(`/platform/support-sessions/${support.id}`, 'DELETE');
          onEnd();
        }}
      />
    </aside>
  );
}

function TenantNav() {
  const { tenant, can } = useTenant();
  const pathname = usePathname();
  const base = `/klanten/${tenant.id}`;
  const tab = (href: string, label: string, active: boolean) => (
    <Link href={href} aria-current={active ? 'page' : undefined}>
      {label}
    </Link>
  );
  return (
    <nav aria-label="Organisatie" className="tabs">
      {tab(base, 'Gegevens', pathname === base)}
      {can('locations:read') &&
        tab(`${base}/locaties`, 'Locaties', pathname.startsWith(`${base}/locaties`))}
      {can('players:read') &&
        tab(`${base}/players`, 'Players', pathname.startsWith(`${base}/players`))}
      {can('media:read') && tab(`${base}/media`, 'Media', pathname.startsWith(`${base}/media`))}
      {can('content:read') &&
        tab(`${base}/producten`, 'Producten', pathname.startsWith(`${base}/producten`))}
      {can('content:read') && tab(`${base}/apps`, 'Apps', pathname.startsWith(`${base}/apps`))}
      {can('content:read') &&
        tab(
          `${base}/afspeellijsten`,
          'Afspeellijsten',
          pathname.startsWith(`${base}/afspeellijsten`),
        )}
      {can('content:read') &&
        tab(
          `${base}/schermindelingen`,
          'Schermindelingen',
          pathname.startsWith(`${base}/schermindelingen`),
        )}
      {can('content:read') &&
        tab(`${base}/huisstijl`, 'Huisstijl', pathname.startsWith(`${base}/huisstijl`))}
      {can('schedules:read') &&
        tab(`${base}/planning`, 'Planning', pathname.startsWith(`${base}/planning`))}
      {can('ads:read') && tab(`${base}/reclame`, 'Reclame', pathname.startsWith(`${base}/reclame`))}
      {can('members:read') && tab(`${base}/leden`, 'Leden', pathname.startsWith(`${base}/leden`))}
      {can('api-keys:manage') &&
        tab(`${base}/koppelingen`, 'Koppelingen', pathname.startsWith(`${base}/koppelingen`))}
      {can('billing:read') &&
        tab(`${base}/facturatie`, 'Facturatie', pathname.startsWith(`${base}/facturatie`))}
    </nav>
  );
}
