import { lookup } from 'node:dns';
import type { IncomingMessage, OutgoingHttpHeaders } from 'node:http';
import { request } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { FeedError } from './feed-error.js';

const TIMEOUT = 15_000;
const MAX_BYTES = 5 * 1024 * 1024;
const CALENDAR = { Accept: 'text/calendar, text/plain;q=0.5' };
const MAX_REDIRECTS = 3;

const blocked = new BlockList();
// Private, local, reserved and shared networks. See the IANA special-purpose address registries.
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4');
}
// Teredo and 6to4 hide an IPv4 address, and the rest is for special use.
for (const [network, prefix] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}
const worldwide = new BlockList();
worldwide.addSubnet('2000::', 3, 'ipv6');

/** Whether this is an address on the public internet. */
export function isPublicAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return !blocked.check(address, 'ipv4');
    case 6:
      // Everything else, such as an IPv4 address in the form of IPv6, is not on the internet.
      return worldwide.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
    default:
      return false;
  }
}

/** What a request may reach. Tests use it to reach a server of their own. */
export interface FetchPolicy {
  isAllowed: (address: string) => boolean;
  /** Null for any. */
  port: number | null;
  ca?: string;
}
const PUBLIC: FetchPolicy = { isAllowed: isPublicAddress, port: 443 };
/** Radio stations often use another port. */
export const ANY_PORT: FetchPolicy = { isAllowed: isPublicAddress, port: null };

/** The text at the address of a calendar. */
export const fetchText = async (address: string, policy = PUBLIC): Promise<string> =>
  readText(await openAddress(address, policy, CALENDAR));

/**
 * Opens an address that a customer typed, and answers when it says that it is fine. The caller reads
 * the answer or destroys it. This server stands next to the database and other
 * services, so it only goes to the public internet: it looks up the name itself, checks every
 * address, and connects to that same address. A redirect is checked again.
 */
export async function openAddress(
  address: string,
  policy: FetchPolicy,
  sent: OutgoingHttpHeaders,
): Promise<IncomingMessage> {
  const signal = AbortSignal.timeout(TIMEOUT);
  let url = parse(address);
  for (let step = 0; step <= MAX_REDIRECTS; step++) {
    const response = await open(url, policy, sent, signal);
    const { statusCode = 0, headers } = response;
    if (statusCode === 200) return response;
    response.destroy();
    if ([301, 302, 303, 307, 308].includes(statusCode) && headers.location) {
      url = parse(headers.location, url);
      continue;
    }
    const isRefusal = statusCode >= 400 && statusCode < 500 && ![408, 429].includes(statusCode);
    throw new FeedError(isRefusal ? 'refused' : 'unreachable');
  }
  throw new FeedError('refused');
}

function parse(address: string, base?: URL): URL {
  try {
    return new URL(address, base);
  } catch {
    throw new FeedError('refused');
  }
}

function open(
  url: URL,
  policy: FetchPolicy,
  sent: OutgoingHttpHeaders,
  signal: AbortSignal,
): Promise<IncomingMessage> {
  const { protocol, port } = url;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const isAllowed =
    protocol === 'https:' &&
    (policy.port === null || Number(port || 443) === policy.port) &&
    // Node does not look up an address that is already one, so check that here.
    (isIP(host) === 0 || policy.isAllowed(host));
  if (!isAllowed) return Promise.reject(new FeedError('not_allowed'));

  const checkedLookup: LookupFunction = (hostname, options, callback) => {
    lookup(hostname, { ...options, all: true }, (error, addresses) => {
      const [first] = addresses ?? [];
      if (error || !first) return callback(error ?? new Error('No address'), '');
      if (!addresses.every((found) => policy.isAllowed(found.address))) {
        return callback(new FeedError('not_allowed'), '');
      }
      if (options.all) callback(null, addresses);
      else callback(null, first.address, first.family);
    });
  };
  return new Promise((resolve, reject) => {
    request(url, {
      ...{ lookup: checkedLookup, signal, agent: false, ca: policy.ca },
      headers: { 'User-Agent': 'DSignOS', ...sent },
    })
      .on('response', resolve)
      .on('error', (error) => {
        reject(error instanceof FeedError ? error : new FeedError('unreachable'));
      })
      .end();
  });
}

export async function readText(response: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of response) {
      size += (chunk as Buffer).length;
      if (size > MAX_BYTES) throw new FeedError('too_large');
      chunks.push(chunk as Buffer);
    }
  } catch (error) {
    throw error instanceof FeedError ? error : new FeedError('unreachable');
  }
  return Buffer.concat(chunks).toString('utf8');
}
