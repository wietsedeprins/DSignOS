import type { IncomingMessage } from 'node:http';
import { FeedError } from './feed-error.js';
import { ANY_PORT, type FetchPolicy, openAddress, readText } from './safe-fetch.js';

/** Where the page on every player comes from: the player itself (ADR-035). */
const PLAYER_ORIGIN = 'http://127.0.0.1:8750';

const headerOf = ({ headers }: IncomingMessage, name: string): string =>
  [headers[name] ?? ''].flat().join(',').toLowerCase();

/** Whether a page of somebody else may show this one. */
export function allowsEmbedding(frameOptions: string, securityPolicy: string): boolean {
  // Several policies are separated by a comma, and all of them count.
  const rules = securityPolicy
    .toLowerCase()
    .split(/[,;]/)
    .map((it) => it.trim().split(/\s+/))
    .filter(([name]) => name === 'frame-ancestors');
  if (rules.length > 0) {
    return rules.every((values) => values.includes('*') || values.includes('http:'));
  }
  return !/deny|sameorigin/i.test(frameOptions);
}

/** Whether a player can show this page. Throws when it cannot, as do the others here. */
export async function checkWebPage(url: string, policy: FetchPolicy = ANY_PORT): Promise<void> {
  const response = await openAddress(url, policy, { Accept: 'text/html,*/*;q=0.5' });
  response.destroy();
  const isAllowed = allowsEmbedding(
    headerOf(response, 'x-frame-options'),
    headerOf(response, 'content-security-policy'),
  );
  if (!isAllowed) throw new FeedError('no_embedding');
}

export async function checkStream(url: string, policy: FetchPolicy = ANY_PORT): Promise<void> {
  const response = await openAddress(url, policy, { Accept: '*/*', Origin: PLAYER_ORIGIN });
  const shared = headerOf(response, 'access-control-allow-origin');
  if (!(await startsLikePlaylist(response))) throw new FeedError('not_a_stream');
  if (shared !== '*' && shared !== PLAYER_ORIGIN) throw new FeedError('no_sharing');
}

export async function checkRadio(url: string, policy: FetchPolicy = ANY_PORT): Promise<void> {
  // The player looks at the name too.
  if (/\.m3u8$/i.test(new URL(url).pathname)) return checkStream(url, policy);
  // A radio never ends, so only what it says about itself is read.
  const response = await openAddress(url, policy, { Accept: 'audio/*' });
  response.destroy();
  const type = headerOf(response, 'content-type').split(';')[0]?.trim() ?? '';
  // These are texts with the real address in them.
  const isList = /mpegurl|scpls/.test(type);
  if (isList || !/^(audio\/|application\/ogg$)/.test(type)) throw new FeedError('not_audio');
}

/** Something else, such as a video, can be large, and is not worth reading completely. */
async function startsLikePlaylist(response: IncomingMessage): Promise<boolean> {
  if (Number(response.headers['content-length'] ?? 0) > 1024 * 1024) {
    response.destroy();
    return false;
  }
  try {
    return (await readText(response)).replace(/^\uFEFF/, '').startsWith('#EXTM3U');
  } catch (error) {
    if (error instanceof FeedError && error.problem === 'too_large') return false;
    throw error;
  }
}
