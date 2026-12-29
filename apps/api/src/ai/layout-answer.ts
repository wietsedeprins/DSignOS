import {
  type App,
  type Brand,
  colorSchema,
  contrast,
  createLayoutSchema,
  isElement,
  type LayoutProposal,
  MAX_ELEMENTS,
  MAX_ZONES,
  MIN_ELEMENT_SIZE,
  MIN_ZONE_SIZE,
  readableOn,
  type TextElement,
  type Zone,
} from '@dsignos/contracts';
import { z } from 'zod';

const box = {
  name: z.string().describe('What this part is, in a word or two'),
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
};
const color = z.string().describe('Such as #1a2b3c');

/** What the model fills in. Its numbers and colors are only a wish: `toProposal` makes them right. */
export const layoutAnswerSchema = z.object({
  name: z.string().describe('A short name for the layout'),
  background: color,
  parts: z
    .array(
      z.union([
        z.object({
          type: z.literal('text'),
          ...box,
          text: z.string(),
          font: z.enum(['heading', 'body']),
          size: z.number().describe('Height of the letters in pixels'),
          bold: z.boolean(),
          italic: z.boolean(),
          color,
          align: z.enum(['left', 'center', 'right']),
          vertical: z.enum(['top', 'middle', 'bottom']),
        }),
        z.object({
          type: z.literal('shape'),
          ...box,
          shape: z.enum(['rectangle', 'ellipse', 'triangle', 'arrow']),
          color,
          opacity: z.number().describe('5 to 100'),
          radius: z.number().describe('Of the corners of a rectangle, in pixels'),
        }),
        z.object({
          type: z.literal('place'),
          ...box,
          fit: z.enum(['contain', 'cover']),
          app: z.string().nullable().describe('The id of an app from the list, or null'),
        }),
        z.object({ type: z.literal('logo'), ...box }),
      ]),
    )
    .describe('From the back to the front'),
});
export type LayoutAnswer = z.infer<typeof layoutAnswerSchema>;
type Part = LayoutAnswer['parts'][number];

interface Size {
  width: number;
  height: number;
}
interface Known {
  brand: Brand;
  /** By the short id that the model knows. */
  apps: ReadonlyMap<string, App>;
}

const between = (value: number, low: number, high: number) =>
  Math.min(Math.max(Math.round(Number.isFinite(value) ? value : low), low), high);

const toColor = (value: string, otherwise: string) =>
  colorSchema.safeParse(value.toLowerCase()).data ?? otherwise;

/** About the width of a letter in the widest of our fonts, and the height of a line, in letters. */
const LETTER = 0.6;
const LINE = 1.2;
const SMALLEST_TEXT = 14;

function linesOf(text: string, perLine: number): number {
  let lines = 0;
  for (const paragraph of text.split('\n')) {
    let used = 0;
    lines++;
    for (const word of paragraph.split(/\s+/)) {
      const needed = used === 0 ? word.length : used + 1 + word.length;
      if (needed <= perLine) used = needed;
      else {
        if (used > 0) lines++;
        used = word.length;
      }
    }
  }
  return lines;
}

/** The size that was asked for, or the largest one with which the text fits in its place. */
export function fittingSize(text: string, size: number, { width, height }: Size): number {
  const longest = Math.max(...text.split(/\s+/).map((word) => word.length));
  let fitting = size;
  while (fitting > SMALLEST_TEXT) {
    const perLine = Math.floor(width / (fitting * LETTER));
    if (longest <= perLine && linesOf(text, perLine) * fitting * LINE <= height) break;
    fitting = Math.max(SMALLEST_TEXT, Math.min(fitting - 1, Math.floor(fitting * 0.95)));
  }
  return fitting;
}

/** Enough for the large letters of a screen, as in WCAG. */
const READABLE = 3;

const covers = (outer: Zone, inner: Zone) =>
  outer.x <= inner.x &&
  outer.y <= inner.y &&
  outer.x + outer.width >= inner.x + inner.width &&
  outer.y + outer.height >= inner.y + inner.height;
const touches = (a: Zone, b: Zone) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Gives a text a color that can be read on what is behind it, and a box when that is unknown. */
function readable(text: TextElement, zone: Zone, behind: Zone[], background: string): TextElement {
  let surface: string | null = background;
  for (const other of behind) {
    if (!touches(other, zone)) continue;
    const { content } = other;
    if (content?.type === 'text') continue;
    if (content?.type === 'shape') {
      const solid = content.shape === 'rectangle' && content.opacity >= 70 && covers(other, zone);
      if (solid) surface = content.color;
    } else surface = null;
  }
  if (surface === null) {
    const back = contrast(text.color, background) >= READABLE ? background : readableOn(text.color);
    return { ...text, background: back };
  }
  return contrast(text.color, surface) >= READABLE ? text : { ...text, color: readableOn(surface) };
}

function toZone(part: Part, size: Size, { brand, apps }: Known): Zone | null {
  const isPlace = part.type === 'place' || part.type === 'logo';
  const smallest = isPlace ? MIN_ZONE_SIZE : MIN_ELEMENT_SIZE;
  const x = between(part.x, 0, size.width - smallest);
  const y = between(part.y, 0, size.height - smallest);
  const place = {
    ...{ x, y },
    width: between(part.width, smallest, size.width - x),
    height: between(part.height, smallest, size.height - y),
  };
  const zone = (fit: Zone['fit'], content: Zone['content']): Zone => ({
    ...{ name: part.name.trim().slice(0, 120) || 'Onderdeel', ...place },
    ...{ fit, lock: 'none', action: null, content },
  });
  switch (part.type) {
    case 'logo':
      return brand.logo && zone('contain', { type: 'media', media: brand.logo });
    case 'place': {
      const app = part.app === null ? undefined : apps.get(part.app);
      return zone(part.fit, app ? { type: 'app', app } : null);
    }
    case 'shape':
      return zone('contain', {
        ...{ type: 'shape', shape: part.shape },
        color: toColor(part.color, brand.colors[0] ?? '#5b8cff'),
        opacity: between(part.opacity, 5, 100),
        radius: between(part.radius, 0, 2000),
      });
    case 'text': {
      const text = part.text.trim().slice(0, 1000);
      if (text === '') return null;
      return zone('contain', {
        ...{ type: 'text', text, bold: part.bold, italic: part.italic },
        font: part.font === 'heading' ? brand.headingFont : brand.bodyFont,
        size: fittingSize(text, between(part.size, SMALLEST_TEXT, 2000), place),
        color: toColor(part.color, '#ffffff'),
        ...{ background: null, align: part.align, vertical: part.vertical },
      });
    }
  }
}

/**
 * A layout that can be saved, whatever the model wrote: everything on the canvas, texts that fit and
 * can be read, and only apps and a logo that this customer has. Null when nothing is left of it.
 */
export function toProposal(answer: LayoutAnswer, size: Size, known: Known): LayoutProposal | null {
  const background = toColor(answer.background, known.brand.colors[0] ?? '#101820');
  const zones: Zone[] = [];
  let [places, elements] = [0, 0];
  for (const part of answer.parts) {
    const zone = toZone(part, size, known);
    if (!zone) continue;
    if (isElement(zone.content) ? ++elements > MAX_ELEMENTS : ++places > MAX_ZONES) continue;
    const { content } = zone;
    zones.push(
      content?.type === 'text'
        ? { ...zone, content: readable(content, zone, zones, background) }
        : zone,
    );
  }
  const name = answer.name.trim().slice(0, 120) || 'Voorstel';
  const { width, height } = size;
  const draft = { name, width, height, background };
  // The same check as when it is saved, so that a proposal never fails later.
  const saved = createLayoutSchema.safeParse({
    ...draft,
    zones: zones.map(({ content, ...zone }) => ({
      ...zone,
      content:
        content?.type === 'media'
          ? { type: 'media', id: content.media.id }
          : content?.type === 'app'
            ? { type: 'app', id: content.app.id }
            : content,
    })),
  });
  return zones.length > 0 && saved.success ? { ...draft, zones } : null;
}
