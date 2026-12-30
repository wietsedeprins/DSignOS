'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { activePath, navFor } from '../lib/navigation';
import { InFrame, NavLink } from './frame';
import { Icon } from './icon';
import { useSession } from './session';
import { useTenant } from './tenant';

/** What belongs to one customer in the frame around the page. */
export function TenantFrame() {
  const { tenant, can } = useTenant();
  const pathname = usePathname();
  const base = `/klanten/${tenant.id}`;
  const active = activePath(pathname.slice(base.length));
  return (
    <>
      <InFrame slot="side">
        <TenantSwitch />
        <nav aria-label="Organisatie" className="menu">
          {navFor(can).map(({ label, items }) => (
            <div key={label ?? ''} className="group">
              {label && <h2>{label}</h2>}
              {items.map((item) => (
                <NavLink
                  key={item.path}
                  href={base + item.path}
                  icon={item.icon}
                  active={item.path === active}
                >
                  {item.label}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
      </InFrame>
      <InFrame slot="bar">
        <Search />
      </InFrame>
    </>
  );
}

/** The name of the customer, and a choice for somebody who works for several. */
function TenantSwitch() {
  const { tenants } = useSession().me;
  const { tenant } = useTenant();
  const router = useRouter();
  if (tenants.length < 2 || !tenants.some(({ id }) => id === tenant.id)) {
    return <p className="tenant">{tenant.name}</p>;
  }
  return (
    <select
      className="tenant"
      aria-label="Andere organisatie openen"
      value={tenant.id}
      onChange={({ target }) => router.push(`/klanten/${target.value}`)}
    >
      {tenants.map(({ id, name }) => (
        <option key={id} value={id}>
          {id === tenant.id ? tenant.name : name}
        </option>
      ))}
    </select>
  );
}

function Search() {
  const { tenant, can } = useTenant();
  const router = useRouter();
  const words = useSearchParams().get('q') ?? '';
  if (!can('players:read')) return null;
  return (
    <form
      // A new key fills in what was looked for, also after going back.
      key={words}
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        const wanted = new FormData(event.currentTarget).get('q');
        const text = typeof wanted === 'string' ? wanted.trim() : '';
        if (text) router.push(`/klanten/${tenant.id}/zoeken?${new URLSearchParams({ q: text })}`);
      }}
    >
      <Icon name="search" />
      <input
        type="search"
        name="q"
        aria-label="Zoek een scherm, bestand of product"
        placeholder="Zoek een scherm, bestand of product"
        defaultValue={words}
        maxLength={120}
      />
    </form>
  );
}
