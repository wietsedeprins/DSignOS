'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { currentNotice, dismissNotice, type Notice, onNotice } from '../lib/notices';
import { Icon } from './icon';

const SHOWN_MS = 6_000;

/** The card in the corner that says whether a change worked. */
export function Notices() {
  const notice = useSyncExternalStore(onNotice, currentNotice, () => undefined);
  const pathname = usePathname();
  // What did not work belongs to the page where it happened.
  useEffect(
    () => () => {
      if (currentNotice()?.kind === 'failed') dismissNotice();
    },
    [pathname],
  );
  return (
    <div className="notices">
      {/* Always there, because screen readers only announce what changes in it. */}
      <div role="status">{notice?.kind === 'done' && <Done key={notice.id} notice={notice} />}</div>
      {/* Not announced: the page has the same text next to the button, as an alert. */}
      {notice?.kind === 'failed' && <Card key={notice.id} notice={notice} />}
    </div>
  );
}

/** Goes away by itself, but not while somebody is reading it with the mouse or keyboard on it. */
function Done({ notice }: { notice: Notice }) {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held) return;
    const timer = setTimeout(dismissNotice, SHOWN_MS);
    return () => clearTimeout(timer);
  }, [held]);
  return (
    <div
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <Card notice={notice} />
    </div>
  );
}

function Card({ notice }: { notice: Notice }) {
  const { kind, title, about, field } = notice;
  return (
    <div className="notice" data-kind={kind}>
      <Icon name={kind === 'done' ? 'check' : 'warning'} />
      <div>
        <strong>{title}</strong>
        {about && <p>{about}</p>}
        {field && (
          <button type="button" onClick={() => showField(field)}>
            Toon het veld
          </button>
        )}
      </div>
      <button type="button" className="close" aria-label="Melding sluiten" onClick={dismissNotice}>
        ×
      </button>
    </div>
  );
}

/** The card goes away, because on a phone it could be in front of the field. The text stays there. */
function showField(field: Element) {
  dismissNotice();
  field.scrollIntoView({ block: 'center' });
  const input = field.matches('input') ? field : field.querySelector('input, select, button');
  if (input instanceof HTMLElement) input.focus({ preventScroll: true });
}
