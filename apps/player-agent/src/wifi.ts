import { execFile } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import { promisify } from 'node:util';
import type { WifiHelp } from '@dsignos/player-protocol';
import { log } from './log.js';

/** Runs nmcli, the command of NetworkManager. Rejects when it fails. */
export type Nmcli = (...args: string[]) => Promise<string>;

export interface Network {
  ssid: string;
  /** Null for one without a password. */
  security: 'wpa-psk' | 'sae' | null;
}

export interface WifiOptions {
  isPaired: () => boolean;
  nmcli?: Nmcli;
  uptimeSeconds?: () => number;
  now?: () => number;
  port?: number;
}

const LOOK_EVERY = 5_000;
/** A router starts slower than this device, for instance after a power failure. */
const PATIENCE = { new: 60_000, paired: 3 * 60_000 };
/** Later on, a network that fails must not put a new code on the screen of a full restaurant. */
const AFTER_START_SECONDS = 30 * 60;
/** While this device offers its own network, it cannot see whether the usual one is back. */
const OPEN_FOR = 10 * 60_000;
/** Somebody is typing. */
const BUSY_FOR = 5 * 60_000;
const REOPEN_AFTER = 60_000;
/** So that the phone still gets the answer. */
const GOODBYE = 1_500;
const PORT = 8751;
const MAX_BODY = 4_096;
const MAX_NETWORKS = 30;

const HOTSPOT = 'dsignos-setup';
const CHOSEN = 'dsignos-wifi';
const TRYING = 'dsignos-wifi-new';
/** Without letters and digits that look like each other. */
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const run: Nmcli = async (...args) =>
  (
    await promisify(execFile)('nmcli', args, {
      timeout: 90_000,
      env: { ...process.env, LC_ALL: 'C' },
    })
  ).stdout;

/**
 * Brings a device without internet on a wifi network, with a phone. The device offers a network of
 * its own, of which only the screen shows the password. On it is one page, to choose a network.
 */
export class WifiSetup extends EventEmitter<{ change: [] }> {
  help: WifiHelp | null = null;
  private readonly nmcli: Nmcli;
  private readonly now: () => number;
  private readonly uptimeSeconds: () => number;
  private readonly isPaired: () => boolean;
  private readonly port: number;

  private timer: NodeJS.Timeout | undefined;
  private isStopped = false;
  /** One thing at a time: a step, or what somebody asked on the page. */
  private work: Promise<void> = Promise.resolve();
  private offlineSince: number | null = null;
  private openedAt = 0;
  private usedAt = -Infinity;
  private networks: Network[] = [];
  private page: Server | null = null;
  private device = '';
  private failed: string | null = null;

  constructor(options: WifiOptions) {
    super();
    this.nmcli = options.nmcli ?? run;
    this.now = options.now ?? (() => performance.now());
    this.uptimeSeconds = options.uptimeSeconds ?? (() => os.uptime());
    this.isPaired = options.isPaired;
    this.port = options.port ?? PORT;
  }

  start(): void {
    // Left behind when the power failed. It would keep the known networks away.
    void this.queue(() => this.forget(HOTSPOT));
    void this.look();
  }

  async stop(): Promise<void> {
    this.isStopped = true;
    clearTimeout(this.timer);
    await this.work;
    if (this.help) await this.close();
  }

  private async look(): Promise<void> {
    await this.step();
    if (!this.isStopped) this.timer = setTimeout(() => void this.look(), LOOK_EVERY);
  }

  /** Looks once, and does what is needed now. */
  step(): Promise<void> {
    return this.queue(async () => {
      if (this.help) {
        const now = this.now();
        const isBusy = now - this.usedAt < BUSY_FOR;
        if (now - this.openedAt < OPEN_FOR || isBusy) return;
        await this.close();
        // The known networks get a chance first.
        this.offlineSince = now - this.patience + REOPEN_AFTER;
        return;
      }
      const { isOnline, wifi } = await this.status();
      if (isOnline || !wifi) {
        this.offlineSince = null;
        this.failed = null;
        return;
      }
      this.offlineSince ??= this.now();
      if (this.now() - this.offlineSince < this.patience) return;
      if (this.isPaired() && this.uptimeSeconds() > AFTER_START_SECONDS) return;
      this.device = wifi;
      await this.open();
    });
  }

  private get patience(): number {
    return this.isPaired() ? PATIENCE.paired : PATIENCE.new;
  }

  private queue(work: () => Promise<void>): Promise<void> {
    this.work = this.work.then(work).catch((error: unknown) => log(`Wifi: ${reasonOf(error)}`));
    return this.work;
  }

  /** Whether a cable or wifi works, and the name of the wifi device. */
  private async status(): Promise<{ isOnline: boolean; wifi: string | null }> {
    const lines = fieldsOf(await this.nmcli('-t', '-f', 'DEVICE,TYPE,STATE,CONNECTION', 'device'));
    const isOnline = lines.some(
      ([, type, state, connection]) =>
        (type === 'ethernet' || type === 'wifi') &&
        /^connected/.test(state ?? '') &&
        connection !== HOTSPOT,
    );
    const wifi = lines.find(([, type, state]) => type === 'wifi' && state !== 'unavailable');
    return { isOnline, wifi: wifi?.[0] ?? null };
  }

  private async open(): Promise<void> {
    const list = ['-t', '-f', 'SSID,SECURITY', 'device', 'wifi', 'list', '--rescan', 'yes'];
    this.networks = networksOf(await this.nmcli(...list).catch(() => ''));
    // From before a power failure.
    await this.forget(HOTSPOT);
    const [ssid, password] = [`DSignOS-${letters(4)}`, letters(10)];
    await this.nmcli(
      ...['device', 'wifi', 'hotspot', 'ifname', this.device, 'con-name', HOTSPOT],
      ...['ssid', ssid, 'password', password],
    );
    try {
      const about = await this.nmcli('-g', 'IP4.ADDRESS', 'device', 'show', this.device);
      const address = /\d+(?:\.\d+){3}/.exec(about)?.[0];
      if (!address) throw new Error('The own network has no address');
      const url = await this.serve(address);
      this.openedAt = this.now();
      this.show({ ssid, password, url, joining: null, failed: this.failed });
      log(`Wifi: offering ${ssid} to choose a network`);
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  private async close(): Promise<void> {
    this.page?.close();
    this.page?.closeAllConnections();
    this.page = null;
    await this.forget(HOTSPOT);
    this.show(null);
  }

  private show(help: WifiHelp | null): void {
    this.help = help;
    this.emit('change');
  }

  private async forget(name: string): Promise<void> {
    await this.nmcli('connection', 'delete', 'id', name).catch(() => undefined);
  }

  private async join({ ssid, security, password }: Network & { password: string }): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, GOODBYE));
    this.page?.close();
    this.page?.closeAllConnections();
    this.page = null;
    await this.forget(HOTSPOT);
    await this.forget(TRYING);
    try {
      await this.nmcli(
        ...['connection', 'add', 'type', 'wifi', 'con-name', TRYING, 'ifname', this.device],
        ...['ssid', ssid, 'connection.autoconnect', 'yes'],
        // It also finds a network that hides its name.
        ...['802-11-wireless.hidden', this.isKnown(ssid) ? 'no' : 'yes'],
        ...(security ? ['wifi-sec.key-mgmt', security, 'wifi-sec.psk', password] : []),
      );
      await this.nmcli('--wait', '45', 'connection', 'up', 'id', TRYING);
      // The one that was chosen before is not needed any more.
      await this.forget(CHOSEN);
      await this.nmcli('connection', 'modify', 'id', TRYING, 'connection.id', CHOSEN);
      this.failed = null;
      this.offlineSince = null;
      log('Wifi: connected');
      this.show(null);
    } catch {
      // The message of nmcli can hold the password.
      log('Wifi: could not join the chosen network');
      await this.forget(TRYING);
      this.failed = ssid;
      this.help = null;
      await this.open();
    }
  }

  private isKnown(ssid: string): boolean {
    return this.networks.some((it) => it.ssid === ssid);
  }

  // ---- The page for a phone ----------------------------------------------------------------------

  private async serve(address: string): Promise<string> {
    const page = createServer((request, response) => {
      this.answer(request, response, host).catch(() => response.destroy());
    });
    await new Promise<void>((resolve, reject) => {
      page.once('error', reject);
      page.listen(this.port, address, resolve);
    });
    this.page = page;
    const host = `${address}:${(page.address() as AddressInfo).port}`;
    return `http://${host}`;
  }

  private async answer(
    request: IncomingMessage,
    response: ServerResponse,
    host: string,
  ): Promise<void> {
    this.usedAt = this.now();
    const send = (status: number, body: string) => {
      response.writeHead(status, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
      });
      response.end(body);
    };
    // Keeps out other websites that are open on the phone.
    const { origin } = request.headers;
    const isOurs = request.headers.host === host && (!origin || origin === `http://${host}`);
    if (!isOurs) return send(403, document('<p>Open het adres dat op het scherm staat.</p>'));
    if (request.method === 'GET') return send(200, this.form());
    if (request.method !== 'POST') return send(405, '');

    const fields = new URLSearchParams(await textOf(request));
    const chosen = fields.get('network') ?? '';
    const ssid = chosen === '' ? (fields.get('name') ?? '').trim() : chosen;
    const password = fields.get('password') ?? '';
    const known = this.networks.find((it) => it.ssid === ssid);
    const network = known ?? { ssid, security: password === '' ? null : 'wpa-psk' };
    const problem = problemOf(network, password);
    if (problem) return send(400, this.form(problem, ssid));
    const { help } = this;
    if (!help || help.joining !== null) return send(409, this.form('Even geduld.', ssid));
    this.show({ ...help, joining: ssid, failed: null });
    void this.queue(() => this.join({ ...network, password }));
    send(
      200,
      document(
        `<h1>Even geduld</h1><p>Het scherm verbindt nu met <strong>${escape(ssid)}</strong>. Dit netwerk van het scherm verdwijnt dan. Kijk op het scherm of het lukt. Dat duurt ongeveer een minuut.</p>`,
      ),
    );
  }

  private form(problem: string | null = null, chosen = ''): string {
    const failed =
      this.failed === null
        ? null
        : `Verbinden met ${this.failed} lukte niet. Kijk het wachtwoord na.`;
    const message = problem ?? failed;
    const options = this.networks.map(
      ({ ssid }) =>
        `<option value="${escape(ssid)}"${ssid === chosen ? ' selected' : ''}>${escape(ssid)}</option>`,
    );
    return document(`<h1>Wifi voor dit scherm</h1>
${message ? `<p class="problem" role="alert">${escape(message)}</p>` : ''}
<form method="post" action="/">
<label>Netwerk
<select name="network">${options.join('')}<option value="">Een ander netwerk…</option></select></label>
<label>Naam, alleen voor een ander netwerk
<input name="name" maxlength="32" autocapitalize="none" autocorrect="off" spellcheck="false"></label>
<label>Wachtwoord
<input name="password" maxlength="64" autocapitalize="none" autocorrect="off" autocomplete="off" spellcheck="false"></label>
<button>Verbinden</button>
</form>
<p>Een netwerk waar je na het verbinden nog moet aanmelden op een webpagina, werkt niet.</p>`);
  }
}

/** nmcli puts a colon between fields, and a backslash before one that belongs to a name. */
export function fieldsOf(text: string): string[][] {
  const lines = text.split('\n').filter((line) => line !== '');
  return lines.map((line) => {
    const fields = [''];
    for (const part of line.match(/\\.|[^\\]/gsu) ?? []) {
      if (part === ':') fields.push('');
      else fields.push(`${fields.pop()}${part.replace(/^\\/, '')}`);
    }
    return fields;
  });
}

/** The strongest first, as nmcli gives them. */
export function networksOf(text: string): Network[] {
  const found = new Map<string, Network>();
  for (const [ssid = '', security = ''] of fieldsOf(text)) {
    // One of a company, with a user name, cannot be chosen here.
    if (ssid === '' || found.has(ssid) || security.includes('802.1X')) continue;
    const isOpen = security === '' || security === '--' || security === 'OWE';
    const isOnlyNew = security.includes('WPA3') && !/WPA[12]/.test(security);
    found.set(ssid, { ssid, security: isOpen ? null : isOnlyNew ? 'sae' : 'wpa-psk' });
  }
  return [...found.values()].slice(0, MAX_NETWORKS);
}

function problemOf({ ssid, security }: Network, password: string): string | null {
  const isPrintable = (text: string) => !/\p{Cc}/u.test(text);
  if (ssid === '') return 'Kies een netwerk of vul de naam in.';
  if (Buffer.byteLength(ssid) > 32 || !isPrintable(ssid)) return 'Deze naam kan niet.';
  if (security === null) return null;
  if (/^[0-9a-f]{64}$/i.test(password)) return null;
  const isLongEnough = password.length >= 8 && Buffer.byteLength(password) <= 63;
  return isLongEnough && isPrintable(password)
    ? null
    : 'Het wachtwoord van een wifinetwerk heeft 8 tot 63 tekens.';
}

const letters = (length: number) =>
  Array.from({ length }, () => LETTERS[randomInt(LETTERS.length)]).join('');

const ENTITIES: Readonly<Record<string, string>> = {
  ...{ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' },
};
const escape = (text: string) => text.replace(/[&<>"']/g, (it) => ENTITIES[it] ?? it);

const reasonOf = (error: unknown) =>
  // The command itself holds a password.
  (error as { stderr?: string }).stderr?.trim().split('\n')[0] ??
  (error instanceof Error && !error.message.startsWith('Command failed')
    ? error.message
    : 'failed');

async function textOf(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new Error('Too long');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const document = (body: string) => `<!doctype html>
<html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>DSignOS</title><style>
body{margin:0 auto;max-width:26rem;padding:1.5rem;font:1.05rem/1.5 system-ui,sans-serif;color:#1c2330}
h1{font-size:1.4rem}label{display:block;margin:1rem 0;font-weight:600}
input,select,button{box-sizing:border-box;width:100%;margin-top:.3rem;padding:.7rem;font:inherit;border:1px solid #8a94a6;border-radius:.4rem;background:#fff;color:inherit}
button{border:0;background:#1d4ed8;color:#fff;font-weight:600}.problem{padding:.7rem;border-radius:.4rem;background:#fde8e8}
</style></head><body>${body}</body></html>`;
