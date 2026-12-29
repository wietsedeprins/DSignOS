import type { ReactNode } from 'react';
import { SessionShell } from '../../components/session';

export default function BillingLayout({ children }: { children: ReactNode }) {
  return <SessionShell>{children}</SessionShell>;
}
