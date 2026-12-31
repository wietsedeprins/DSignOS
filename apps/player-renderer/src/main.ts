import type { ContentRef, PlaybackEvent } from '@dsignos/contracts';
import type {
  AdOffer,
  AdRequest,
  OpenedContent,
  Pulse,
  ScreenState,
} from '@dsignos/player-protocol';
import { drawCode, wifiCode } from '@dsignos/app-views';
import '@dsignos/app-views/fonts.css';
import '@dsignos/app-views/style.css';
import { countFrames, setVolume } from './media';
import { MusicPlayer } from './music';
import { takeScreenshot } from './screenshot';
import { Stage } from './stage';
import './style.css';

const PULSE_EVERY = 5_000;
const RETRY_EVERY = 2_000;
const MAX_WAITING = 1_000;
/** The agent is on this device, so it answers at once or not at all. */
const AGENT_LIMIT = 3_000;

const NOTICES = {
  downloading: 'Inhoud wordt gedownload…',
  nothing_planned: 'Dit scherm is gekoppeld. Er is nog niets gepland.',
};

const byId = (id: string): HTMLElement => {
  const element = document.getElementById(id);
  if (!element) throw new Error(`No element ${id}`);
  return element;
};
const [screen, notice, pairing] = [byId('screen'), byId('notice'), byId('pairing')];
const wifi = byId('wifi');

let state: ScreenState | undefined;
const now = () => Date.now() + (state?.clockOffsetMs ?? 0);

const send = (path: string, body: object, signal?: AbortSignal): Promise<Response> =>
  fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    ...(signal && { signal }),
  });
const post = async (path: string, body: object): Promise<number> => (await send(path, body)).status;

async function requestAd(request: AdRequest): Promise<AdOffer | null> {
  try {
    const response = await send('/api/ad', request, AbortSignal.timeout(AGENT_LIMIT));
    return response.ok ? ((await response.json()) as AdOffer | null) : null;
  } catch {
    return null;
  }
}

async function open(ref: ContentRef): Promise<OpenedContent | null> {
  try {
    const response = await send('/api/open', ref, AbortSignal.timeout(AGENT_LIMIT));
    return response.ok ? ((await response.json()) as OpenedContent | null) : null;
  } catch {
    return null;
  }
}

// ---- Playback log. The agent stores it; here it waits only while the agent restarts. ----------

const waiting: PlaybackEvent[] = [];
let sending = false;

async function sendEvents(): Promise<void> {
  if (sending) return;
  sending = true;
  try {
    for (let event = waiting[0]; event; event = waiting[0]) {
      const status = await post('/api/playback', event);
      // Refused for good. Anything else can go better later.
      if (status >= 500) break;
      waiting.shift();
    }
  } catch {
    // The agent is restarting. The timer below tries again.
  } finally {
    sending = false;
  }
}

const stage = new Stage(byId('stage'), {
  now,
  timezone: () => state?.timezone ?? 'Europe/Brussels',
  appData: (appId) => state?.appData[appId] ?? null,
  report: (event) => {
    waiting.push({ eventId: crypto.randomUUID(), ...event, manifestVersion: lastVersion });
    if (waiting.length > MAX_WAITING) waiting.shift();
    void sendEvents();
  },
  requestAd,
  rotation: () => state?.rotation ?? 0,
  open,
  isCurrent: ({ manifestVersion, startBefore }) =>
    manifestVersion === state?.playing?.manifestVersion && now() < startBefore,
});
const music = new MusicPlayer();
/** Of what is on the screen. The end of the last item is reported after the state has changed. */
let lastVersion = 0;

// ---- What the agent says ---------------------------------------------------------------------

function apply(next: ScreenState): void {
  if (state && state.build !== next.build) {
    location.reload();
    return;
  }
  state = next;
  screen.style.setProperty('--rotation', `${next.rotation}deg`);
  screen.classList.toggle('sideways', next.rotation % 180 !== 0);

  setVolume(next.volume / 100);
  stage.show(next.playing, next.off);
  music.play(next.playing?.music ?? null);
  if (next.playing) lastVersion = next.playing.manifestVersion;

  // Nothing about the state of the system over content that a customer has chosen.
  const message = next.pairing || !next.notice ? '' : NOTICES[next.notice];
  notice.textContent = message;
  notice.hidden = message === '';
  showPairing(next);
  showWifi(next);
}

const line = (tag: string, text: string) =>
  Object.assign(document.createElement(tag), { textContent: text });

/** How to bring this device on a wifi network with a phone. In a corner while something plays. */
function showWifi({ wifi: help, playing, off }: ScreenState): void {
  wifi.hidden = !help || off;
  if (!help || wifi.hidden) return;
  wifi.classList.toggle('corner', playing !== null);
  if (help.joining !== null) {
    wifi.replaceChildren(line('p', `Verbinden met ${help.joining}…`));
    return;
  }
  const step = (title: string, code: string, ...lines: string[]) => {
    const box = document.createElement('div');
    box.append(line('h2', title), drawCode(code), ...lines.map((text) => line('p', text)));
    return box;
  };
  const { ssid, password, url, failed } = help;
  const join = { ssid, password, security: 'wpa' as const, hidden: false };
  const steps = document.createElement('div');
  steps.className = 'steps';
  steps.append(
    step('1. Verbind je telefoon', wifiCode(join), `Netwerk ${ssid}`, `Wachtwoord ${password}`),
    step('2. Kies je wifi', url, url.replace('http://', '')),
  );
  wifi.replaceChildren(
    line('h1', 'Dit scherm heeft geen internet'),
    ...(failed === null
      ? []
      : [line('p', `Verbinden met ${failed} lukte niet. Kijk het wachtwoord na.`)]),
    steps,
    line('p', 'Of steek een netwerkkabel in het toestel.'),
  );
}

function showPairing({ pairing: wanted, playing, off, wifi }: ScreenState): void {
  // Without a code there is nothing to do at the screen, so content stays undisturbed.
  const hasNothingToAsk = wanted?.code === null && (playing !== null || wifi !== null);
  pairing.hidden = !wanted || off || hasNothingToAsk;
  if (!wanted || pairing.hidden) return;
  pairing.classList.toggle('corner', playing !== null);
  if (wanted.code === null) {
    pairing.replaceChildren(line('p', 'Geen verbinding met DSignOS. Controleer het netwerk.'));
  } else if (playing) {
    pairing.replaceChildren(line('p', 'Opnieuw koppelen'), line('strong', wanted.code));
  } else {
    pairing.replaceChildren(
      line('p', 'Geef deze code in het dashboard in, bij de player van dit scherm.'),
      line('strong', wanted.code),
    );
  }
}

// ---- Buttons, sensors and touch ------------------------------------------------------------------

addEventListener('keydown', (event) => {
  // Nothing that a button sends may do something in the browser, such as loading the page again.
  event.preventDefault();
  const trigger = state?.triggers.find(({ code }) => code === event.code);
  if (trigger) stage.signal(trigger, event.repeat);
});
// A web page on the screen can take the keys for itself.
addEventListener('blur', () => {
  setTimeout(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    focus();
  });
});
// What a long press would open.
addEventListener('contextmenu', (event) => event.preventDefault());

// The browser connects again by itself when the agent restarts.
const agent = new EventSource('/api/events');
agent.onmessage = ({ data }: MessageEvent<string>) => apply(JSON.parse(data) as ScreenState);

/** Without an answer the agent says that it failed, so there is nothing to report here. */
agent.addEventListener('screenshot', ({ data: id }: MessageEvent<string>) => {
  takeScreenshot(screen, state?.rotation ?? 0)
    .then((picture) =>
      fetch(`/api/screenshot/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'image/jpeg' },
        body: picture,
      }),
    )
    .catch((error: unknown) => console.error('Screenshot failed', error));
});

setInterval(() => void sendEvents(), RETRY_EVERY);
setInterval(() => {
  const pulse: Pulse = { playing: stage.isPlaying, frames: countFrames() };
  void post('/api/pulse', pulse).catch(() => undefined);
}, PULSE_EVERY);
