import { type Media, type Orientation, type TextElement, type Zone } from '@dsignos/contracts';
import { orientationOf, type Size, SIZES } from './layouts';
import { type Design, type HouseStyle, LETTER, TEMPLATES, toDesign } from './templates';

/** A design that only needs words, and at most one photo, before a screen can show it. */
export interface StartDesign {
  id: string;
  name: string;
  description: string;
  design: Design;
}

const isOpen = ({ content }: Zone) => content === null;

const PHOTO_ONLY = {
  id: 'eigen-beeld',
  name: 'Eigen foto of video',
  description: 'Je eigen beeld over het hele scherm.',
};

/** Apps, lists and several photos ask for more than a first screen should. */
export function startDesigns(hangs: Orientation, brand: HouseStyle | null): StartDesign[] {
  const ready = TEMPLATES.filter(({ sector }) => sector !== 'noodmelding').flatMap((template) =>
    template.sizes
      .filter((size) => orientationOf(size) === hangs)
      .map((size) => ({
        id: template.id,
        name: template.name,
        description: template.description,
        design: toDesign(template, size, brand),
      }))
      .filter(({ design: { zones } }) => {
        const open = zones.filter(isOpen);
        return open.length === 0 || (open.length === 1 && open[0]?.name === 'Foto');
      }),
  );
  const size = SIZES.find((it) => orientationOf(it.size) === hangs)?.size;
  return size ? [...ready, { ...PHOTO_ONLY, design: photoOnly(size) }] : ready;
}

const photoOnly = (size: Size): Design => ({
  ...size,
  background: '#000000',
  zones: [
    {
      name: 'Foto',
      x: 0,
      y: 0,
      ...size,
      fit: 'contain',
      lock: 'none',
      action: null,
      content: null,
    },
  ],
});

export interface Filling {
  /** By the place of the zone in the design. */
  texts: Record<number, string>;
  photo: Media | null;
}

/** The texts that somebody can change, each with the place of its zone. */
export const textsIn = ({ zones }: Design): { at: number; name: string; text: string }[] =>
  zones.flatMap(({ name, content }, at) =>
    content?.type === 'text' ? [{ at, name, text: content.text }] : [],
  );

export const needsPhoto = ({ zones }: Design): boolean => zones.some(isOpen);

export function fillIn(design: Design, { texts, photo }: Filling): Design {
  return {
    ...design,
    zones: design.zones.map((zone, at) => {
      const { content } = zone;
      if (content === null) {
        return photo ? { ...zone, content: { type: 'media', media: photo } } : zone;
      }
      const text = texts[at];
      if (content.type !== 'text' || text === undefined || text === content.text) return zone;
      return { ...zone, content: { ...content, text, size: sizeFor(text, content, zone) } };
    }),
  };
}

const LINE = 1.2;
const SMALLEST = 16;
/** Divisions leave a little too much behind the decimal point. */
const ROUNDING = 1e-6;

/** The letters get smaller when a longer text would not fit. An estimate, on the safe side. */
function sizeFor(text: string, { text: before, size: largest }: TextElement, box: Size): number {
  // What fitted on the only line there is, tells more about the letters than the estimate does.
  const isLine = box.height < 2 * largest * LINE;
  const letter = isLine ? Math.min(LETTER, box.width / (largest * before.length)) : LETTER;
  const longestWord = Math.max(...text.split(/\s+/).map((word) => word.length));
  const fits = (size: number) => {
    const letters = box.width / (size * letter);
    if (longestWord > letters) return false;
    const lines = text
      .split('\n')
      .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / letters - ROUNDING)), 0);
    return lines === 1 || lines * size * LINE <= box.height;
  };
  let size = largest;
  while (size > SMALLEST && !fits(size)) size -= 1;
  return size;
}
