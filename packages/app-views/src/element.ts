import {
  type BuiltInFont,
  type Element as LayoutElement,
  type Font,
  isBuiltInFont,
  type ShapeElement,
  type TextElement,
} from '@dsignos/contracts';

const SVG = 'http://www.w3.org/2000/svg';

/** As in fonts.css. */
export const FONT_NAMES: Readonly<Record<BuiltInFont, string>> = {
  inter: 'Inter',
  montserrat: 'Montserrat',
  oswald: 'Oswald',
  'bebas-neue': 'Bebas Neue',
  'playfair-display': 'Playfair Display',
  lora: 'Lora',
  caveat: 'Caveat',
  pacifico: 'Pacifico',
};

export const fontFamily = (font: Font): string =>
  `"${isBuiltInFont(font) ? FONT_NAMES[font] : `own-${font}`}", system-ui, "Noto Sans", sans-serif`;

const loading = new Map<string, Promise<void>>();

/** Makes an uploaded font known to the page. Without it, texts are in a font of the system. */
export function loadFont(id: string, url: string): Promise<void> {
  let work = loading.get(id);
  if (!work) {
    const face = new FontFace(`own-${id}`, `url(${JSON.stringify(url)})`);
    work = face.load().then(
      () => void document.fonts.add(face),
      () => void loading.delete(id),
    );
    loading.set(id, work);
  }
  return work;
}

/** Resolves when the letters of this text are there, or cannot come. Never rejects. */
export async function fontReady({ font, bold, text }: TextElement): Promise<void> {
  const style = `${bold ? 700 : 400} 16px ${fontFamily(font)}`;
  await document.fonts.load(style, text || 'a').catch(() => undefined);
}

/**
 * Draws a text or a shape in this box, which must be a size container. Sizes are a part of the box,
 * so they scale along with the canvas. A text only ever becomes text, never HTML.
 */
export function mountElement(
  parent: HTMLElement,
  element: LayoutElement,
  size: { width: number; height: number },
): () => void {
  const root = element.type === 'text' ? drawText(element, size.height) : drawShape(element, size);
  parent.append(root);
  return () => root.remove();
}

const FLEX = { top: 'flex-start', middle: 'center', bottom: 'flex-end' } as const;

function drawText(text: TextElement, height: number): HTMLElement {
  const root = document.createElement('div');
  root.className = 'element-text';
  Object.assign(root.style, {
    ...{ fontFamily: fontFamily(text.font), fontSize: `${(text.size / height) * 100}cqh` },
    ...{ fontWeight: text.bold ? '700' : '400', fontStyle: text.italic ? 'italic' : 'normal' },
    ...{ color: text.color, textAlign: text.align, justifyContent: FLEX[text.vertical] },
    backgroundColor: text.background ?? 'transparent',
  });
  const words = document.createElement('div');
  words.textContent = text.text;
  root.append(words);
  return root;
}

function drawShape(
  { shape, color, opacity, radius }: ShapeElement,
  { width, height }: { width: number; height: number },
): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'element-shape');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.opacity = String(opacity / 100);
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', outlineOf(shape, width, height, radius));
  path.setAttribute('fill', color);
  svg.append(path);
  return svg;
}

export function outlineOf(
  shape: ShapeElement['shape'],
  width: number,
  height: number,
  radius: number,
): string {
  const [x, y] = [width / 2, height / 2];
  switch (shape) {
    case 'rectangle': {
      const r = Math.min(radius, x, y);
      if (r === 0) return `M0 0H${width}V${height}H0Z`;
      const corner = (to: string) => `A${r} ${r} 0 0 1 ${to}`;
      return [
        `M${r} 0H${width - r}${corner(`${width} ${r}`)}V${height - r}`,
        `${corner(`${width - r} ${height}`)}H${r}${corner(`0 ${height - r}`)}V${r}`,
        `${corner(`${r} 0`)}Z`,
      ].join('');
    }
    case 'ellipse':
      return `M0 ${y}A${x} ${y} 0 0 1 ${width} ${y}A${x} ${y} 0 0 1 0 ${y}Z`;
    case 'triangle':
      return `M${x} 0L${width} ${height}H0Z`;
    case 'arrow': {
      // To the right. The head is as long as half the height, if there is room for that.
      const head = Math.max(0, width - Math.min(width * 0.6, height * 0.8));
      const [top, bottom] = [height * 0.28, height * 0.72];
      return `M0 ${top}H${head}V0L${width} ${y}L${head} ${height}V${bottom}H0Z`;
    }
  }
}
