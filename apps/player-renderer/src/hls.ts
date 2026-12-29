import Hls from 'hls.js';
import workerPath from 'hls.js/dist/hls.worker.js?url';

const RETRY_AFTER = 3_000;

/** Plays a stream in this element, and keeps trying when it stops. Returns how to end it. */
export function attachHls(element: HTMLMediaElement, url: string, onEnd: () => void): () => void {
  const hls = new Hls({
    workerPath,
    // A zone does not get more pixels than it has.
    capLevelToPlayerSize: element instanceof HTMLVideoElement,
    // A player shows a stream for days, so it must forget what is over.
    backBufferLength: 10,
    maxBufferLength: 20,
    maxMaxBufferLength: 60,
  });
  let retry: ReturnType<typeof setTimeout> | undefined;
  let recovered = 0;
  hls.on(Hls.Events.FRAG_BUFFERED, () => (recovered = 0));
  hls.on(Hls.Events.ERROR, (_, { fatal, type }) => {
    if (!fatal) return;
    if (type === Hls.ErrorTypes.MEDIA_ERROR && recovered++ < 2) {
      hls.recoverMediaError();
    } else if (type === Hls.ErrorTypes.NETWORK_ERROR && hls.levels.length > 0) {
      // Whoever plays it notices when the picture stands still for too long.
      clearTimeout(retry);
      retry = setTimeout(() => hls.startLoad(), RETRY_AFTER);
    } else onEnd();
  });
  hls.loadSource(url);
  hls.attachMedia(element);
  return () => {
    clearTimeout(retry);
    hls.destroy();
  };
}
