'use client';

import type { CurrentUser } from '@dsignos/contracts';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, type ReactNode, useContext, useState } from 'react';
import { createPortal } from 'react-dom';
import { callApi } from '../lib/api';
import { describeError } from '../lib/errors';
import { Icon, type IconName } from './icon';

interface Slots {
  side: HTMLElement | null;
  bar: HTMLElement | null;
}

const SlotContext = createContext<Slots>({ side: null, bar: null });

/** Puts something of a page in the menu on the left (`side`) or in the bar at the top. */
export function InFrame({ slot, children }: { slot: keyof Slots; children: ReactNode }) {
  const target = useContext(SlotContext)[slot];
  return target && createPortal(children, target);
}

/** The menu on the left, and the bar at the top with the account. */
export function Frame({ me: { user }, children }: { me: CurrentUser; children: ReactNode }) {
  const pathname = usePathname();
  const [side, setSide] = useState<HTMLElement | null>(null);
  const [bar, setBar] = useState<HTMLElement | null>(null);
  // On a small screen. It belongs to one page, so it closes when somebody goes to another.
  const [openOn, setOpenOn] = useState<string>();
  const open = openOn === pathname;
  return (
    <SlotContext value={{ side, bar }}>
      <div className="frame">
        <div className="side" data-open={open}>
          <div className="top">
            <Link href="/" className="brand">
              <span className="mark">
                <Icon name="play" />
              </span>
              DSignOS
            </Link>
            <button
              type="button"
              className="secondary toggle"
              aria-expanded={open}
              onClick={() => setOpenOn(open ? undefined : pathname)}
            >
              Menu
            </button>
          </div>
          <div className="menus">
            <div className="slot" ref={setSide} />
            {user.platformRole !== 'user' && (
              <nav aria-label="DSignOS" className="menu">
                <h2>Platform</h2>
                <NavLink href="/klanten" icon="people" active={pathname === '/klanten'}>
                  Klanten
                </NavLink>
                {user.platformRole === 'platform_admin' && (
                  <>
                    <NavLink
                      href="/facturatie"
                      icon="invoice"
                      active={pathname.startsWith('/facturatie')}
                    >
                      Facturatie
                    </NavLink>
                    <NavLink href="/website" icon="chart" active={pathname === '/website'}>
                      Website
                    </NavLink>
                  </>
                )}
              </nav>
            )}
          </div>
        </div>
        <div className="page">
          <header className="bar">
            <div className="slot" ref={setBar} />
            <Link href="/account" className="who">
              <span className="initials" aria-hidden="true">
                {initialsOf(user.displayName)}
              </span>
              {user.displayName}
            </Link>
            <Logout />
          </header>
          <main className="wide">{children}</main>
        </div>
      </div>
    </SlotContext>
  );
}

interface NavLinkProps {
  href: string;
  icon: IconName;
  active: boolean;
  children: ReactNode;
}

export function NavLink({ href, icon, active, children }: NavLinkProps) {
  return (
    <Link href={href} aria-current={active ? 'page' : undefined}>
      <Icon name={icon} />
      {children}
    </Link>
  );
}

const initialsOf = (name: string): string => {
  const words = name.match(/\p{L}+/gu) ?? [];
  return [words[0], words.length > 1 ? words.at(-1) : undefined]
    .map((word) => [...(word ?? '')][0] ?? '')
    .join('')
    .toUpperCase();
};

function Logout() {
  const router = useRouter();
  const [error, setError] = useState<string>();
  return (
    <>
      <button
        type="button"
        className="secondary"
        onClick={() => {
          callApi('/auth/logout', 'POST')
            .then(() => router.replace('/login'))
            .catch((cause: unknown) => setError(describeError(cause)));
        }}
      >
        Uitloggen
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
