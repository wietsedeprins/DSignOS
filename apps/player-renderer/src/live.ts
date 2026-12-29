import type { AppOf, LiveApp } from '@dsignos/contracts';
import { attachHls } from './hls';
import {
  atMost,
  follow,
  LOAD_LIMIT,
  type Medium,
  playVideo,
  type Problem,
  release,
  sleep,
} from './media';

const PROBE_LIMIT = 10_000;
const MINUTE = 60_000;
/** Parts of the Pi itself that also look like a camera. */
const NOT_A_CAMERA = /pispbe|rp1-cfe|unicam|bcm2835|rpivid|hevc/i;

/** Something from outside. Without a connection it fails, and a playlist goes on without it. */
export function prepareLive(app: LiveApp, durationMs: number, silent: boolean): Medium {
  switch (app.type) {
    case 'webpage':
      return prepareWebPage(app.settings, durationMs);
    case 'stream':
      return prepareStream(app.settings, durationMs, silent);
    case 'camera':
      return prepareCamera(app.settings, durationMs, silent);
  }
}

/** The error page of the browser looks like any other page from here, so ask first. */
async function isReachable(url: string): Promise<boolean> {
  try {
    await fetch(url, {
      ...{ mode: 'no-cors', credentials: 'omit', referrerPolicy: 'no-referrer' },
      ...{ cache: 'no-store', signal: AbortSignal.timeout(PROBE_LIMIT) },
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * The page of a customer, in a frame that runs in a process of its own. It cannot replace our page,
 * open windows, ask questions, download, or use a camera or microphone (ADR-074).
 */
function makeFrame(url: string, zoom: number, top: number): HTMLIFrameElement {
  const frame = document.createElement('iframe');
  // Its own origin is never ours: that one has http, and these always https.
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
  frame.referrerPolicy = 'no-referrer';
  const scale = zoom / 100;
  frame.style.width = `${100 / scale}%`;
  frame.style.height = `calc(${100 / scale}% + ${top}px)`;
  frame.style.transform = `scale(${scale}) translateY(${-top}px)`;
  frame.src = url;
  return frame;
}

function prepareWebPage(
  { url, zoom, top, refreshMinutes }: AppOf<'webpage'>['settings'],
  durationMs: number,
): Medium {
  const element = document.createElement('div');
  element.className = 'live-item';
  element.dataset.hidden = `Webpagina: ${new URL(url).hostname}`;
  const ending = new AbortController();
  const { signal } = ending;

  /** Puts a new frame behind the old one, and takes that away when the new one has something. */
  const load = async (): Promise<Problem> => {
    if (!(await isReachable(url))) return 'load';
    if (signal.aborted) return null;
    const previous = element.querySelector('iframe');
    const frame = makeFrame(url, zoom, top);
    const loaded = new Promise<void>((resolve) => {
      frame.addEventListener('load', () => resolve(), { once: true });
    });
    element.prepend(frame);
    // Some pages keep loading something forever. They are shown as they are.
    await Promise.race([loaded, sleep(LOAD_LIMIT, signal)]);
    previous?.remove();
    return null;
  };
  const keepFresh = async () => {
    while (refreshMinutes > 0 && !signal.aborted) {
      await sleep(refreshMinutes * MINUTE, signal);
      // When it cannot be reached now, the old one stays.
      if (!signal.aborted) await load();
    }
  };
  return {
    element,
    ready: load().then((problem) => {
      if (!problem) void keepFresh();
      return problem;
    }),
    play: async (stop) => {
      await sleep(durationMs, stop);
      return null;
    },
    dispose: () => {
      ending.abort();
      element.remove();
    },
  };
}

function prepareStream(
  { url, fit, sound }: AppOf<'stream'>['settings'],
  durationMs: number,
  silent: boolean,
): Medium {
  const { element, video } = videoBox(fit, !sound || silent);
  let ended = false;
  let problem: Problem = null;
  let detach: () => void = () => undefined;
  const ready = new Promise<Problem>((resolve) => {
    video.addEventListener('loadeddata', () => resolve(null), { once: true });
    video.addEventListener('ended', () => (ended = true));
    detach = attachHls(video, url, () => {
      problem = 'decode';
      resolve('load');
      // Ends the wait in playVideo.
      video.dispatchEvent(new Event('error'));
    });
  });
  return {
    element,
    ready: atMost(ready, LOAD_LIMIT),
    play: async (stop) => {
      problem ??= await playVideo(video, durationMs, stop);
      return problem;
    },
    isBroken: () => ended || problem !== null,
    dispose: () => {
      detach();
      release(video);
      element.remove();
    },
  };
}

function prepareCamera(
  { device, fit, sound }: AppOf<'camera'>['settings'],
  durationMs: number,
  silent: boolean,
): Medium {
  const { element, video } = videoBox(fit, !sound || silent);
  // Who is in the picture has nothing to do with whoever asks for a screenshot.
  element.dataset.hidden = 'Camera';
  let stream: MediaStream | null = null;
  let disposed = false;
  let problem: Problem = null;
  const open = async (): Promise<Problem> => {
    try {
      stream = await openCamera(device, sound && !silent);
    } catch {
      return 'load';
    }
    if (disposed) {
      stopTracks(stream);
      return null;
    }
    const started = new Promise<void>((resolve) => {
      video.addEventListener('loadeddata', () => resolve(), { once: true });
    });
    for (const track of stream.getVideoTracks()) {
      // Somebody pulled out the plug.
      track.addEventListener('ended', () => {
        problem = 'stalled';
        video.dispatchEvent(new Event('error'));
      });
    }
    video.srcObject = stream;
    await started;
    return null;
  };
  return {
    element,
    ready: atMost(open(), LOAD_LIMIT),
    play: async (stop) => {
      problem ??= await playVideo(video, durationMs, stop);
      return problem;
    },
    isBroken: () => problem !== null,
    dispose: () => {
      disposed = true;
      stopTracks(stream);
      release(video);
      element.remove();
    },
  };
}

function videoBox(fit: string, muted: boolean) {
  const element = document.createElement('div');
  element.className = 'live-item';
  const video = document.createElement('video');
  video.style.objectFit = fit;
  video.muted = muted;
  follow(video);
  element.append(video);
  return { element, video };
}

const stopTracks = (stream: MediaStream | null) =>
  stream?.getTracks().forEach((track) => track.stop());

/** The first camera with this in its name, and the sound that belongs to it. */
async function openCamera(name: string, sound: boolean): Promise<MediaStream> {
  const devices = await namedDevices();
  const wanted = name.toLowerCase();
  const camera = devices.find(
    ({ kind, label }) =>
      kind === 'videoinput' && !NOT_A_CAMERA.test(label) && label.toLowerCase().includes(wanted),
  );
  if (!camera) throw new Error('No camera');
  const microphone = devices.find(
    ({ kind, groupId }) => kind === 'audioinput' && groupId === camera.groupId,
  );
  return navigator.mediaDevices.getUserMedia({
    video: {
      deviceId: { exact: camera.deviceId },
      ...{ width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
    },
    audio: sound &&
      microphone !== undefined && {
        deviceId: { exact: microphone.deviceId },
        // This is the sound of a programme, and not of somebody who makes a call.
        ...{ echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      },
  });
}

/** Browsers only tell the names after a camera was opened once. */
async function namedDevices(): Promise<MediaDeviceInfo[]> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  if (devices.some(({ label }) => label !== '')) return devices;
  stopTracks(await navigator.mediaDevices.getUserMedia({ video: true }));
  return navigator.mediaDevices.enumerateDevices();
}
