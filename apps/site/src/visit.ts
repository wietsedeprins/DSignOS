import { askForCookies, identify, type Who } from './consent';

/**
 * Counts visits, for the owner of the website. Without a yes to cookies it sends no more than what is
 * below, without anything that connects one message to the next. After a yes `who` is added. The web
 * server passes it on without the visitor's address, see Caddyfile. What this tells must match
 * privacy.html.
 */
type Counted =
  | { type: 'view'; page: string; source: string | null; campaign: string }
  | { type: 'demo'; way: 'mail' | 'phone'; source: string | null; campaign: string }
  | { type: 'click'; on: 'login' | 'look' }
  | {
      type: 'leave';
      page: string;
      seconds: number;
      visit: { bounced: boolean; sections: string[] } | null;
    }
  | { type: 'section'; section: string }
  | { type: 'accept'; page: string; source: string | null; campaign: string }
  | { type: 'refuse'; visitor: string | null };

/** Who stays this long, or clicks, did not come here by mistake. */
const BOUNCE_SECONDS = 10;
const MAX_SECONDS = 1800;
/** A part of the page must be in the middle of the screen this long to count as seen. */
const SEEN_MS = 1000;

let who: Who | undefined;

/** Tells whether it arrived. The visitor has nothing to do with a count that fails. */
async function send(event: Counted): Promise<boolean> {
  try {
    const { ok } = await fetch('/tellen', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(event.type === 'refuse' ? event : { ...event, who }),
      // Also when the visitor leaves at once.
      keepalive: true,
      // The answer about cookies comes back as one, see apps/api/src/website.
      credentials: event.type === 'accept' || event.type === 'refuse' ? 'same-origin' : 'omit',
    });
    return ok;
  } catch {
    return false;
  }
}

/** Only the name of the website before this one, and null when that is this one. */
function readSource(): string | null {
  if (!document.referrer) return '';
  const { hostname } = new URL(document.referrer);
  return hostname === location.hostname ? null : hostname;
}

/** What the owner put in a link, such as ?utm_source=flyer&utm_campaign=opening. */
function readCampaign(): string {
  const query = new URLSearchParams(location.search);
  return ['utm_source', 'utm_campaign']
    .map((name) => query.get(name)?.trim())
    .filter(Boolean)
    .join(' / ')
    .replace(/[^\p{L}\p{N} ._/+-]/gu, '-')
    .slice(0, 80);
}

const [navigation] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
const page = location.pathname === '/index.html' ? '/' : location.pathname;
const source = readSource();
const campaign = source === null ? '' : readCampaign();
const isNewPage = navigation?.type === 'navigate';
const seen = new Set<string>();
let clicked = false;
who = identify(!isNewPage ? 'same page' : source === null ? 'next page' : 'new visit');

document.addEventListener('click', ({ target }) => {
  const link = target instanceof Element && target.closest('a');
  if (!link) return;
  clicked = true;
  const href = link.getAttribute('href') ?? '';
  if (href.startsWith('mailto:')) void send({ type: 'demo', way: 'mail', source, campaign });
  if (href.startsWith('tel:')) void send({ type: 'demo', way: 'phone', source, campaign });
  if (link.dataset.count === 'login') void send({ type: 'click', on: 'login' });
  if (link.dataset.count === 'look') void send({ type: 'click', on: 'look' });
});

/** Notes which parts of the first page were looked at. */
function watchSections(): void {
  const timers = new Map<Element, ReturnType<typeof setTimeout>>();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        clearTimeout(timers.get(target));
        if (isIntersecting)
          timers.set(
            target,
            setTimeout(() => {
              if (seen.has(target.id)) return;
              seen.add(target.id);
              if (who) void send({ type: 'section', section: target.id });
            }, SEEN_MS),
          );
      }
    },
    { rootMargin: '-40% 0px' },
  );
  for (const section of document.querySelectorAll('section[id]')) observer.observe(section);
}

// Loading a page again, or going back to it, is not a new visit.
if (isNewPage) {
  void send({ type: 'view', page, source, campaign });
  watchSections();
  const start = performance.now();
  // On a phone this is often the last thing that a page hears. Once: whoever comes back is not
  // counted again.
  const leave = () => {
    if (document.visibilityState !== 'hidden') return;
    document.removeEventListener('visibilitychange', leave);
    const seconds = Math.min(Math.round((performance.now() - start) / 1000), MAX_SECONDS);
    const bounced = seconds < BOUNCE_SECONDS && !clicked;
    const visit = source === null ? null : { bounced, sections: [...seen] };
    void send({ type: 'leave', page, seconds, visit });
  };
  document.addEventListener('visibilitychange', leave);
}

askForCookies({
  accepted: (visitor) => {
    who = visitor;
    // The visit must be known before what was seen in it.
    void send({ type: 'accept', page, source, campaign }).then(() => {
      for (const section of seen) void send({ type: 'section', section });
    });
  },
  refused: (visitor) => {
    who = undefined;
    return send({ type: 'refuse', visitor });
  },
});
