'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTenant } from './tenant';

const PAGES = [
  ['', 'Campagnes'],
  ['/adverteerders', 'Adverteerders'],
  ['/plaatsen', 'Reclameplaatsen'],
  ['/rapport', 'Rapport'],
] as const;

export function AdsNav() {
  const { tenant } = useTenant();
  const pathname = usePathname();
  const base = `/klanten/${tenant.id}/reclame`;
  return (
    <nav aria-label="Reclame" className="subnav">
      {PAGES.map(([path, label]) => (
        <Link
          key={path}
          href={base + path}
          aria-current={pathname === base + path ? 'page' : undefined}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
