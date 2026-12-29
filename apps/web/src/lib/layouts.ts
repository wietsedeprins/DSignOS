import {
  isElement,
  type Orientation,
  type SaveZone,
  type SaveZoneContent,
  type Zone,
  type ZoneContent,
} from '@dsignos/contracts';

export interface Size {
  width: number;
  height: number;
}

/** What the size of a layout can be without typing it. Any other size is possible too. */
export const SIZES: { label: string; size: Size }[] = [
  { label: 'liggend', size: { width: 1920, height: 1080 } },
  { label: 'staand', size: { width: 1080, height: 1920 } },
  { label: 'vierkant', size: { width: 1080, height: 1080 } },
  { label: 'liggend 4:3', size: { width: 1440, height: 1080 } },
  { label: 'brede strook', size: { width: 1920, height: 540 } },
  { label: 'smalle strook', size: { width: 1920, height: 360 } },
  { label: 'twee schermen naast elkaar', size: { width: 3840, height: 1080 } },
];

export const sizeText = ({ width, height }: Size): string => {
  const known = SIZES.find(({ size }) => size.width === width && size.height === height);
  return `${known ? `${known.label}, ` : ''}${width} × ${height}`;
};

export const orientationOf = ({ width, height }: Size): Orientation =>
  width >= height ? 'landscape' : 'portrait';

export function toSaveContent(content: ZoneContent | null): SaveZoneContent | null {
  if (content === null || isElement(content)) return content;
  if (content.type === 'media') return { type: 'media', id: content.media.id };
  if (content.type === 'playlist') return { type: 'playlist', id: content.id };
  return { type: 'app', id: content.app.id };
}

export const toSaveZones = (zones: Zone[]): SaveZone[] =>
  zones.map(({ content, action, ...rest }) => ({
    ...rest,
    content: toSaveContent(content),
    action:
      action?.type === 'show'
        ? { type: 'show', content: { type: action.content.type, id: action.content.id } }
        : action,
  }));
