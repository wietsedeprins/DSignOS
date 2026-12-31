import type { Metadata } from 'next';
import { connection } from 'next/server';
import type { ReactNode } from 'react';
import '@dsignos/app-views/fonts.css';
import '@dsignos/app-views/dashboard-fonts.css';
import '@dsignos/app-views/style.css';
import './globals.css';
import { Notices } from '../components/notices';

export const metadata: Metadata = { title: 'DSignOS' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  // A page that was rendered beforehand cannot hold the nonce of its Content-Security-Policy.
  await connection();
  return (
    <html lang="nl-BE">
      <body>
        {children}
        <Notices />
      </body>
    </html>
  );
}
