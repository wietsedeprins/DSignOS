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

/** From 0 for black to 1 for white, as in WCAG. */
function brightness(color: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => {
    const value = parseInt(color.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** From 1 to 21, as in WCAG. */
export function contrast(first: string, second: string): number {
  const [dark, light] = [brightness(first), brightness(second)].sort((a, b) => a - b);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

/** Black or white, whichever is easier to read on this color. */
export const readableOn = (color: string): string =>
  contrast(color, '#ffffff') >= contrast(color, '#111111') ? '#ffffff' : '#111111';
