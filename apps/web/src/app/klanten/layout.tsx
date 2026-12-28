import type { ReactNode } from 'react';
import { SessionShell } from '../../components/session';

export default function CustomersLayout({ children }: { children: ReactNode }) {
  return <SessionShell>{children}</SessionShell>;
}
