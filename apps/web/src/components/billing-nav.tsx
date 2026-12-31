'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export function BillingNav() {
  const pathname = usePathname();
  const link = (href: string, label: string) => (
    <Link href={href} aria-current={pathname === href ? 'page' : undefined}>
      {label}
    </Link>
  );
  return (
    <nav aria-label="Facturatie" className="subnav">
      {link('/facturatie', 'Facturen')}
      {link('/facturatie/openstaand', 'Openstaand')}
      {link('/facturatie/plannen', 'Abonnementen')}
      {link('/facturatie/automatisch', 'Automatisch versturen')}
      {link('/facturatie/ai', 'AI-verbruik')}
    </nav>
  );
}
