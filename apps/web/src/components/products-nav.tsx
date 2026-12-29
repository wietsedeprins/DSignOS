'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTenant } from './tenant';

const PAGES = [
  ['', 'Producten'],
  ['/acties', 'Acties en happy hour'],
  ['/import', 'Excel'],
] as const;

export function ProductsNav() {
  const { tenant } = useTenant();
  const pathname = usePathname();
  const base = `/klanten/${tenant.id}/producten`;
  return (
    <nav aria-label="Producten" className="subnav">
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
