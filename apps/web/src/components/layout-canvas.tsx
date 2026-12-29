'use client';

import { mountElement } from '@dsignos/app-views';
import { type Element, isElement, type Orientation, type Zone } from '@dsignos/contracts';
import { type CSSProperties, useEffect, useRef } from 'react';
import type { Design } from '../lib/templates';
import { orientationOf, type Size } from '../lib/layouts';
import { AppView } from './app-view';

/** Where a zone stands, as a part of the canvas, so that it scales along. */
export function placeOf(zone: Zone, { width, height }: Size): CSSProperties {
  const percent = (part: number, whole: number) => `${(part / whole) * 100}%`;
  return {
    left: percent(zone.x, width),
    top: percent(zone.y, height),
    width: percent(zone.width, width),
    height: percent(zone.height, height),
  };
}

/** The shape of a canvas or a screen. A standing one gets less width, or it would be too tall. */
export const frameOf = ({ width, height }: Size): CSSProperties => ({
  aspectRatio: `${width} / ${height}`,
  maxWidth: `${Math.min(40, (width / height) * 36)}rem`,
});

/** A text or a shape as screens draw it, because it is the same code. */
function ElementView({ element, width, height }: Size & { element: Element }) {
  const box = useRef<HTMLDivElement>(null);
  const key = JSON.stringify(element);
  useEffect(() => {
    if (!box.current) return;
    return mountElement(box.current, JSON.parse(key) as Element, { width, height });
  }, [key, width, height]);
  return <div className="element-view" ref={box} />;
}

export function ZoneView({ zone: { content, fit, name, width, height } }: { zone: Zone }) {
  if (isElement(content)) return <ElementView {...{ element: content, width, height }} />;
  if (content?.type === 'app') {
    return <AppView app={content.app.app} feed={content.app.feed} empty={content.app.name} />;
  }
  const media = content?.type === 'media' ? content.media : content?.cover;
  if (!media?.thumbnailUrl) return <span className="empty">{name}</span>;
  return (
    // The image is small already, and its signed address is private to this user.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={media.thumbnailUrl} alt="" draggable={false} style={{ objectFit: fit }} />
  );
}

function Zones({ zones, size }: { zones: Zone[]; size: Size }) {
  return zones.map((zone, index) => (
    <div key={index} className="zone" style={placeOf(zone, size)}>
      <ZoneView zone={zone} />
    </div>
  ));
}

/** Small and without a screen around it, to choose from. */
export function DesignThumbnail({ design }: { design: Design }) {
  const { width, height, background, zones } = design;
  return (
    <span className="design" aria-hidden="true">
      <span className="canvas" style={{ background, ...fitInside(design) }}>
        <Zones zones={zones} size={{ width, height }} />
      </span>
    </span>
  );
}

const fitInside = ({ width, height }: Size): CSSProperties => ({
  aspectRatio: `${width} / ${height}`,
  // The box around it is 16 by 9.
  ...(width / height >= 16 / 9 ? { height: 'auto' } : { width: 'auto' }),
});

const SCREENS: Record<Orientation, Size> = {
  landscape: { width: 1920, height: 1080 },
  portrait: { width: 1080, height: 1920 },
};

interface PreviewProps extends Design {
  /** How the screen hangs. The layout keeps its shape, so a different one leaves black bars. */
  screen?: Orientation;
}

export function LayoutPreview({ zones, background, width, height, screen }: PreviewProps) {
  const hangs = screen ?? orientationOf({ width, height });
  const frame = SCREENS[hangs];
  const scale = Math.min(frame.width / width, frame.height / height);
  return (
    <div
      className="screen"
      style={frameOf(frame)}
      role="img"
      aria-label={`Voorbeeld op een ${hangs === 'landscape' ? 'liggend' : 'staand'} scherm`}
    >
      <div
        className="canvas"
        style={{
          background,
          width: `${((width * scale) / frame.width) * 100}%`,
          height: `${((height * scale) / frame.height) * 100}%`,
        }}
      >
        <Zones zones={zones} size={{ width, height }} />
      </div>
    </div>
  );
}
