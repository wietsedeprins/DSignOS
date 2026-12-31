/**
 * Counts visits, for the owner of the website. It keeps nothing on the visitor's device, and sends no
 * more than what is below. The web server passes it on without the visitor's address, see Caddyfile.
 */
type Counted =
  { type: 'view'; page: string; source: string | null } | { type: 'demo'; way: 'mail' | 'phone' };

function send(event: Counted): void {
  fetch('/tellen', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(event),
    // Also when the visitor leaves at once.
    keepalive: true,
    credentials: 'omit',
  }).catch(() => undefined); // The visitor has nothing to do with a count that fails.
}

/** Only the name of the website before this one, and null when that is this one. */
function source(): string | null {
  if (!document.referrer) return '';
  const { hostname } = new URL(document.referrer);
  return hostname === location.hostname ? null : hostname;
}

const [navigation] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
// Loading a page again, or going back to it, is not a new visit.
if (navigation?.type === 'navigate') {
  const page = location.pathname === '/index.html' ? '/' : location.pathname;
  send({ type: 'view', page, source: source() });
}

document.addEventListener('click', ({ target }) => {
  const href = target instanceof Element && target.closest('a')?.getAttribute('href');
  if (!href) return;
  if (href.startsWith('mailto:')) send({ type: 'demo', way: 'mail' });
  if (href.startsWith('tel:')) send({ type: 'demo', way: 'phone' });
});

export {};
