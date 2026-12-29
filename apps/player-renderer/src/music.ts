import type { ScreenMusic } from '@dsignos/player-protocol';
import { attachHls } from './hls';
import { followSound, releaseSound, sleep } from './media';

const FIRST_RETRY = 5_000;
const LONGEST_RETRY = 60_000;
const LOOK_EVERY = 5_000;
/** A radio may fill its buffer again for this long. */
const SILENT_AFTER = 20_000;

/** Plays the music behind the content. It goes on when the next content has the same music. */
export class MusicPlayer {
  private key = 'null';
  private stopping = new AbortController();

  play(music: ScreenMusic | null): void {
    const key = JSON.stringify(music);
    if (key === this.key) return;
    this.key = key;
    this.stopping.abort();
    this.stopping = new AbortController();
    if (music) void run(music, this.stopping.signal);
  }
}

async function run(music: ScreenMusic, stop: AbortSignal): Promise<void> {
  let pause = FIRST_RETRY;
  let last: string | null = null;
  while (!stop.aborted) {
    const round: string[] = music.kind === 'radio' ? [music.url] : orderOf(music, last);
    let heard = false;
    for (const url of round) {
      if (stop.aborted) return;
      last = url;
      if (await playOne(url, stop)) heard = true;
    }
    if (heard) pause = FIRST_RETRY;
    // A radio has no end, so it was cut off. When no track works, trying again at once is no use.
    if (music.kind === 'tracks' && heard) continue;
    await sleep(pause, stop);
    if (!heard) pause = Math.min(LONGEST_RETRY, pause * 2);
  }
}

/** Every track once. A new round does not begin with what was just heard. */
export function orderOf(
  { urls, shuffle }: { urls: string[]; shuffle: boolean },
  last: string | null,
): string[] {
  if (!shuffle) return urls;
  const order = [...urls];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j] as string, order[i] as string];
  }
  if (order.length > 1 && order[0] === last) order.push(order.shift() as string);
  return order;
}

/** Until its end, or until it is silent for too long. Whether there was anything to hear. */
async function playOne(url: string, stop: AbortSignal): Promise<boolean> {
  const element = new Audio();
  const finished = new AbortController();
  const over = AbortSignal.any([stop, finished.signal]);
  const finish = () => finished.abort();
  element.addEventListener('ended', finish);
  element.addEventListener('error', finish);
  followSound(element);
  let detach: () => void = () => undefined;
  if (url.startsWith('https:') && /\.m3u8$/i.test(new URL(url).pathname)) {
    detach = attachHls(element, url, finish);
  } else element.src = url;

  // Fails when it has ended before it began, and then `over` says so.
  element.play().catch(() => undefined);
  let position = 0;
  let movedAt = performance.now();
  while (!over.aborted) {
    await sleep(LOOK_EVERY, over);
    if (element.currentTime !== position) {
      position = element.currentTime;
      movedAt = performance.now();
    } else if (performance.now() - movedAt > SILENT_AFTER) finish();
  }
  const heard = element.currentTime > 0;
  releaseSound(element);
  detach();
  element.pause();
  element.removeAttribute('src');
  element.load();
  return heard;
}
