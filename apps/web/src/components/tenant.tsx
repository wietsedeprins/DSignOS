'use client';

import type { Feature, Permission } from '@dsignos/contracts';
import { createContext, type ReactNode, useCallback, useContext, useEffect } from 'react';
import { callApi } from '../lib/api';
import { openTenant, type TenantAccess } from '../lib/tenant-access';
import { AiAccess } from './ai';
import { ConfirmButton } from './confirm-button';
import { Loaded, useResource } from './resource';
import { useSession } from './session';
import { SupportForm } from './support-form';
import { TenantFrame } from './tenant-frame';

interface TenantValue extends TenantAccess {
  can: (permission: Permission) => boolean;
  /** Whether the subscription includes this. The API checks it too. */
  has: (feature: Feature) => boolean;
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
            value={{
              ...access,
              reload,
              can: (needed) => access.permissions.includes(needed),
              has: (needed) => access.tenant.features.includes(needed),
            }}
          >
            {access.support && <SupportBanner support={access.support} onEnd={reload} />}
            <TenantFrame />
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
        done="Supportmodus beëindigd"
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
