import type { Media } from '@dsignos/contracts';
import { playingTime } from '../lib/labels';

/** The small picture of an image or video, or an empty box while there is none. */
export function MediaThumbnail({ media }: { media: Media }) {
  return (
    <span className="thumbnail">
      {media.thumbnailUrl && (
        // The image is small already, and its signed address is private to this user.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={media.thumbnailUrl} alt="" loading="lazy" />
      )}
      {media.kind === 'audio' && (
        <span className="note" aria-hidden="true">
          ♪
        </span>
      )}
      {media.durationMs !== null && <span className="time">{playingTime(media.durationMs)}</span>}
    </span>
  );
}
