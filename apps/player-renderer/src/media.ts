import { type AppMoment, fontReady, loadFont, mountApp, mountElement } from '@dsignos/app-views';
import type { DrawnApp } from '@dsignos/contracts';
import type { ScreenElementItem, ScreenItem } from '@dsignos/player-protocol';

export const LOAD_LIMIT = 20_000;
const STALLED_AFTER = 15_000;
/** A chosen length within this distance of the real one means the whole video. */
const WHOLE_VIDEO_MARGIN = 250;

/** Null when it went well. */
export type Problem = 'load' | 'load_timeout' | 'autoplay' | 'decode' | 'stalled' | null;

/** One picture, video or app on the screen, loaded ahead of its turn. */
export interface Medium {
  element: HTMLElement;
  /** Settles when it can be shown. Never rejects. */
  ready: Promise<Problem>;
  /** Settles when its time is over. Never rejects. */
  play: (stop: AbortSignal) => Promise<Problem>;
  dispose: () => void;
  /** It cannot be shown again as it is. Left out for what has nothing that can break. */
  isBroken?: () => boolean;
}

const frames = { total: 0, dropped: 0 };
const videos = new Set<HTMLVideoElement>();
const sounds = new Set<HTMLAudioElement>();
let volume = 1;

/** From 0 to 1, for what plays now and for what comes next. */
export function setVolume(next: number): void {
  volume = next;
  for (const element of [...videos, ...sounds]) element.volume = volume;
}

/** Of all videos since the page was loaded. */
export function countFrames(): { total: number; dropped: number } {
  const sum = { ...frames };
  for (const video of videos) addFrames(sum, video);
  return sum;
}

function addFrames(sum: typeof frames, video: HTMLVideoElement): void {
  const { totalVideoFrames, droppedVideoFrames } = video.getVideoPlaybackQuality();
  sum.total += totalVideoFrames;
  sum.dropped += droppedVideoFrames;
}

export function sleep(ms: number, stop: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (stop.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      stop.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    stop.addEventListener('abort', done);
  });
}

/** Lets this follow the volume, and counts its frames, until `release`. */
export function follow(element: HTMLVideoElement): void {
  element.volume = volume;
  element.playsInline = true;
  element.disablePictureInPicture = true;
  videos.add(element);
}

/** False when that was done before. Without this, Chromium keeps the decoder for a while. */
export function release(element: HTMLVideoElement): boolean {
  if (!videos.delete(element)) return false;
  addFrames(frames, element);
  element.pause();
  element.removeAttribute('src');
  element.srcObject = null;
  element.load();
  element.remove();
  return true;
}

export function followSound(element: HTMLAudioElement): void {
  element.volume = volume;
  sounds.add(element);
}
export const releaseSound = (element: HTMLAudioElement): boolean => sounds.delete(element);

export const atMost = (work: Promise<Problem>, ms: number): Promise<Problem> =>
  Promise.race([
    work,
    new Promise<Problem>((resolve) => setTimeout(() => resolve('load_timeout'), ms)),
  ]);

export function prepare(item: ScreenItem, fit: string, muted: boolean): Medium {
  return item.kind === 'image' ? prepareImage(item, fit) : prepareVideo(item, fit, muted);
}

/** Drawn by the page itself, so there is nothing to wait for. */
export function prepareApp(
  { app, durationMs }: { app: DrawnApp; durationMs: number },
  moment: () => AppMoment,
): Medium {
  const element = document.createElement('div');
  element.className = 'app-item';
  const unmount = mountApp(element, app, { moment });
  return {
    element,
    ready: Promise.resolve(null),
    play: async (stop) => {
      await sleep(durationMs, stop);
      return null;
    },
    dispose: () => {
      unmount();
      element.remove();
    },
  };
}

/** A text waits for its letters, or everybody would see them change. */
export function prepareElement(item: ScreenElementItem): Medium {
  const { element: part, durationMs, fontUrl } = item;
  const element = document.createElement('div');
  element.className = 'element-item';
  const unmount = mountElement(element, part, item);
  const letters = async (): Promise<Problem> => {
    if (part.type !== 'text') return null;
    if (fontUrl !== null) await loadFont(part.font, fontUrl);
    await fontReady(part);
    return null;
  };
  return {
    element,
    // Another font is better than no text.
    ready: atMost(letters(), LOAD_LIMIT).then(() => null),
    play: async (stop) => {
      await sleep(durationMs, stop);
      return null;
    },
    dispose: () => {
      unmount();
      element.remove();
    },
  };
}

function prepareImage({ url, durationMs }: ScreenItem, fit: string): Medium {
  const element = new Image();
  element.style.objectFit = fit;
  element.src = url;
  return {
    element,
    // Decoding ahead prevents a flash when it appears.
    ready: atMost(
      element.decode().then(
        () => null,
        () => 'load' as const,
      ),
      LOAD_LIMIT,
    ),
    play: async (stop) => {
      await sleep(durationMs ?? 10_000, stop);
      return null;
    },
    dispose: () => element.remove(),
  };
}

function prepareVideo({ url, durationMs }: ScreenItem, fit: string, muted: boolean): Medium {
  const element = document.createElement('video');
  element.style.objectFit = fit;
  element.muted = muted;
  element.preload = 'auto';
  follow(element);
  const ready = new Promise<Problem>((resolve) => {
    element.addEventListener('loadeddata', () => resolve(null), { once: true });
    element.addEventListener('error', () => resolve('load'), { once: true });
  });
  element.src = url;
  return {
    element,
    ready: atMost(ready, LOAD_LIMIT),
    play: (stop) => playVideo(element, durationMs, stop),
    dispose: () => {
      release(element);
    },
  };
}

export async function playVideo(
  element: HTMLVideoElement,
  durationMs: number | null,
  stop: AbortSignal,
): Promise<Problem> {
  const finished = new AbortController();
  const over = AbortSignal.any([stop, finished.signal]);
  let problem: Problem = null;
  const finish = (found: Problem) => {
    problem ??= found;
    finished.abort();
  };
  element.addEventListener('ended', () => finish(null), { signal: over });
  element.addEventListener('error', () => finish('decode'), { signal: over });
  try {
    await element.play();
  } catch {
    if (over.aborted) return problem;
    return 'autoplay';
  }
  const isCut = durationMs !== null && durationMs < element.duration * 1_000 - WHOLE_VIDEO_MARGIN;
  if (isCut) void sleep(durationMs, over).then(() => finish(null));

  let position = element.currentTime;
  while (!over.aborted) {
    await sleep(STALLED_AFTER, over);
    if (over.aborted) break;
    if (element.currentTime === position) finish('stalled');
    position = element.currentTime;
  }
  return problem;
}
