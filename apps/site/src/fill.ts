export interface SiteDetails {
  url: string | null;
  dashboardUrl: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
  address: string | null;
  enterpriseNumber: string | null;
}

/** Without these the website must not be found yet. */
const REQUIRED = {
  url: 'adres van de website',
  email: 'e-mailadres',
  company: 'bedrijfsnaam',
  address: 'adres van het bedrijf',
  enterpriseNumber: 'ondernemingsnummer',
} as const;

const DEMO_SUBJECT = encodeURIComponent('Demo van DSignOS');

export function missing(details: SiteDetails): string[] {
  return (Object.keys(REQUIRED) as (keyof typeof REQUIRED)[])
    .filter((key) => !details[key])
    .map((key) => REQUIRED[key]);
}

const escape = (text: string) =>
  text.replace(
    /[&<>"]/g,
    (sign) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[sign]!,
  );

const link = (href: string, text: string, className = '') =>
  `<a ${className && `class="${className}" `}href="${escape(href)}">${escape(text)}</a>`;

const open = (what: string) => `<span class="open">Nog in te vullen: ${what}</span>`;

const field = (details: SiteDetails, key: keyof typeof REQUIRED) => {
  const value = details[key];
  return value ? escape(value) : open(REQUIRED[key]);
};

function head(details: SiteDetails, path: string): string {
  if (missing(details).length > 0) return '<meta name="robots" content="noindex" />';
  const page = escape(details.url! + path);
  return `<link rel="canonical" href="${page}" /><meta property="og:url" content="${page}" /><meta property="og:image" content="${escape(details.url!)}/delen.png" />`;
}

/** Puts the details of the owner and the drawings in a page. */
export function fill(
  html: string,
  details: SiteDetails,
  path: string,
  drawing: (name: string) => string,
): string {
  const { email, phone, dashboardUrl } = details;
  const parts: Record<string, string> = {
    head: head(details, path),
    demo: email
      ? link(`mailto:${email}?subject=${DEMO_SUBJECT}`, 'Vraag een demo', 'button dark')
      : open(REQUIRED.email),
    email: email ? link(`mailto:${email}`, email) : open(REQUIRED.email),
    // Not everybody has a mail program that opens by itself, so the address is there to read too.
    contact: [
      email && `Of mail naar ${link(`mailto:${email}`, email)}`,
      phone &&
        `${email ? 'of bel' : 'Bel'} ${link(`tel:${phone.replace(/\(0\)|[^+\d]/g, '')}`, phone)}`,
    ]
      .filter(Boolean)
      .join(' '),
    login: dashboardUrl ? `<a data-count="login" href="${escape(dashboardUrl)}">Inloggen</a>` : '',
    company: field(details, 'company'),
    address: field(details, 'address'),
    enterpriseNumber: field(details, 'enterpriseNumber'),
  };
  return html.replace(/<!-- (?:(tekening) )?([a-zA-Z]+) -->/g, (all, isDrawing, name: string) => {
    if (isDrawing) return drawing(name);
    if (!(name in parts)) throw new Error(`Unknown part in a page: ${all}`);
    return parts[name]!;
  });
}
