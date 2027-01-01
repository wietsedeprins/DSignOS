/**
 * Asks whether cookies are allowed, and remembers the answer. Before a yes nothing but the answer is
 * kept on the visitor's device. What this does must match privacy.html.
 */

/**
 * Holds `nee`, or the random number of a visitor who said yes. apps/api sets it too. With `nee.` and
 * a number, somebody withdrew and the server does not know it yet.
 */
const ANSWER = 'dsignos_cookies';
/** The random number of this visit. Goes away after half an hour without a new page. */
const VISIT = 'dsignos_bezoek';
const NO = 'nee';
/** WEBSITE_COOKIE_DAYS in packages/contracts/src/website.ts. */
const ANSWER_SECONDS = 180 * 86_400;
const VISIT_SECONDS = 30 * 60;

export interface Who {
  visitor: string;
  visit: string;
  timeZone: string;
}

function read(name: string): string | undefined {
  const found = document.cookie.split('; ').find((cookie) => cookie.startsWith(`${name}=`));
  return found?.slice(name.length + 1) || undefined;
}

function write(name: string, value: string, seconds: number): void {
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${name}=${value}; Path=/; Max-Age=${seconds}; SameSite=Lax${secure}`;
}

/** As crypto.randomUUID, which only exists on https. */
function randomNumber(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return [...bytes]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-');
}

/** The number of somebody who said yes. */
function visitor(): string | undefined {
  const answer = read(ANSWER);
  return answer?.startsWith(NO) ? undefined : answer;
}

/**
 * Who this is, when that may be known. A page that was opened from elsewhere begins a new visit, and
 * so does one after a long pause.
 */
export function identify(page: 'new visit' | 'next page' | 'same page'): Who | undefined {
  const known = visitor();
  if (!known) return undefined;
  const current = page === 'new visit' ? undefined : read(VISIT);
  // Loading a page again is not counted, so it cannot begin a visit either.
  if (!current && page === 'same page') return undefined;
  const visit = current ?? randomNumber();
  write(VISIT, visit, VISIT_SECONDS);
  return { visitor: known, visit, timeZone: new Intl.DateTimeFormat().resolvedOptions().timeZone };
}

interface Answers {
  accepted: (who: Who) => void;
  /** With the number of who said yes before. Tells whether the message arrived. */
  refused: (visitor: string | null) => Promise<boolean>;
}

const QUESTION = `<div class="wide">
  <div>
    <h2>Mogen we cookies gebruiken?</h2>
    <p>Dan zien we of je terugkomt, uit welk land je komt en hoe je door de site gaat. Zo maken we
    de site beter en zien we welke reclame werkt. We delen dat met niemand. Zonder cookies werkt alles even goed. Je kunt je keuze
    altijd aanpassen via “Cookies”, onderaan. <a href="/privacy.html#cookies">Meer uitleg</a></p>
    <p role="status"></p>
  </div>
  <div class="answers">
    <button type="button" class="button dark" data-answer="no">Nee, geen cookies</button>
    <button type="button" class="button dark" data-answer="yes">Ja, dat mag</button>
  </div>
</div>`;

/** Shows the question once, and again when somebody asks for it at the bottom of the page. */
export function askForCookies({ accepted, refused }: Answers): void {
  const box = document.createElement('section');
  box.className = 'cookies';
  box.ariaLabel = 'Cookies';
  box.innerHTML = QUESTION;
  const status = box.querySelector('[role="status"]')!;
  const number = document.querySelector<HTMLElement>('[data-visitor]');
  const opener = document.querySelector<HTMLButtonElement>('[data-cookies]')!;

  const showNumber = () => {
    const known = visitor();
    if (number) number.textContent = known ?? 'Je hebt er geen.';
    status.textContent = known ? 'Je zei ja. Kies je nu nee, dan wissen we wat we weten.' : '';
  };
  const no = async (known: string | null) => {
    // From here on nobody is followed, also when the message does not arrive.
    write(ANSWER, known ? `${NO}.${known}` : NO, ANSWER_SECONDS);
    write(VISIT, '', 0);
    close();
    if (await refused(known)) write(ANSWER, NO, ANSWER_SECONDS);
  };
  const yes = () => {
    if (!visitor()) {
      write(ANSWER, randomNumber(), ANSWER_SECONDS);
      const who = identify('new visit');
      // Somebody can have switched off cookies in the browser.
      if (who) accepted(who);
    }
    close();
  };
  const close = () => {
    const hadFocus = box.contains(document.activeElement);
    box.remove();
    showNumber();
    if (hadFocus) opener.focus({ preventScroll: true });
  };

  box.addEventListener('click', ({ target }) => {
    const answer = target instanceof HTMLElement && target.dataset.answer;
    if (answer === 'yes') yes();
    if (answer === 'no') void no(visitor() ?? null);
  });
  opener.hidden = false;
  opener.addEventListener('click', () => {
    showNumber();
    document.body.append(box);
    box.querySelector('button')!.focus();
  });
  showNumber();
  const answer = read(ANSWER);
  const left = answer?.startsWith(`${NO}.`) && answer.slice(NO.length + 1);
  if (left) void no(left);
  if (!answer) document.body.append(box);
}
