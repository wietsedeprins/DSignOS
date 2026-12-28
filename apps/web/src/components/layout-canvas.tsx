'use client';

import { CANVAS, type Orientation, type Zone } from '@dsignos/contracts';
import { type CSSProperties, useEffect, useState } from 'react';

/** Where a zone stands, as a part of the canvas, so that it scales along. */
export function placeOf(zone: Zone, orientation: Orientation): CSSProperties {
  const { width, height } = CANVAS[orientation];
  const percent = (part: number, whole: number) => `${(part / whole) * 100}%`;
  return {
    left: percent(zone.x, width),
    top: percent(zone.y, height),
    width: percent(zone.width, width),
    height: percent(zone.height, height),
  };
}

export function ZoneView({ zone: { content, fit, name } }: { zone: Zone }) {
  if (content?.type === 'app') return <Clock />;
  const media = content?.type === 'media' ? content.media : content?.cover;
  if (!media?.thumbnailUrl) return <span className="empty">{name}</span>;
  return (
    // The image is small already, and its signed address is private to this user.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={media.thumbnailUrl} alt="" draggable={false} style={{ objectFit: fit }} />
  );
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1_000);
    return () => clearInterval(timer);
  }, []);
  return <time className="clock">{now.toLocaleTimeString('nl-BE', { timeStyle: 'short' })}</time>;
}

interface PreviewProps {
  zones: Zone[];
  background: string;
  orientation: Orientation;
  /** How the screen hangs. The layout keeps its shape, so a different one leaves black bars. */
  screen: Orientation;
}

export function LayoutPreview({ zones, background, orientation, screen }: PreviewProps) {
  const { width, height } = CANVAS[orientation];
  const frame = CANVAS[screen];
  const scale = Math.min(frame.width / width, frame.height / height);
  return (
    <div
      className={`screen ${screen}`}
      role="img"
      aria-label={`Voorbeeld op een ${screen === 'landscape' ? 'liggend' : 'staand'} scherm`}
    >
      <div
        className="canvas"
        style={{
          background,
          width: `${((width * scale) / frame.width) * 100}%`,
          height: `${((height * scale) / frame.height) * 100}%`,
        }}
      >
        {zones.map((zone, index) => (
          <div key={index} className="zone" style={placeOf(zone, orientation)}>
            <ZoneView zone={zone} />
          </div>
        ))}
      </div>
    </div>
  );
}
