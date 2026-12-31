import type { AppOf, DrawnApp } from '@dsignos/contracts';
import { type AppMoment, describeApp, tickerText } from './describe.js';
import { qrCode } from './drawings.js';
import { box, type Drawing, isDrawing, type Node } from './node.js';

export interface AppHost {
  /** Asked every second. */
  moment: () => AppMoment;
}

const SVG = 'http://www.w3.org/2000/svg';
/** In widths of a letter per second: about four, six and nine letters. */
const TICKER_SPEED = { slow: 2, normal: 3, fast: 4.5 };

/**
 * Draws an app in this box and keeps it up to date. Letters become as large as fits. Returns how to
 * remove it. Customers' text only ever becomes text, never HTML.
 */
export function mountApp(parent: HTMLElement, app: DrawnApp, { moment }: AppHost): () => void {
  const { color, accent, background } = app.settings;
  const root = document.createElement('div');
  root.className = 'app';
  root.style.color = color;
  root.style.setProperty('--app-accent', accent);
  if (background !== null) root.style.backgroundColor = background;
  parent.append(root);

  let shown = '';
  let shape = '';
  let content: HTMLElement | null = null;
  let resized = false;
  const update = () => {
    const node = describeApp(app, moment());
    const next = JSON.stringify(node);
    if (next !== shown) {
      shown = next;
      content = node && (build(node, app) as HTMLElement);
      root.replaceChildren(...(content ? [content] : []));
      // Digits are all as wide, so a clock that only counts on keeps its size.
      const nextShape = next.replace(/\d/g, '0');
      if (nextShape === shape && !resized && root.dataset.size) {
        root.style.fontSize = root.dataset.size;
        return;
      }
      shape = nextShape;
    } else if (!resized) return;
    resized = false;
    if (!content || root.clientWidth === 0) return;
    if (app.type === 'ticker') {
      const size = Math.min(root.clientHeight * 0.6, root.clientWidth * 0.12);
      root.style.fontSize = `${size}px`;
      run(root, content, app, moment().now);
    } else {
      // With three dishes the letters need not fill the screen.
      const largest =
        app.type === 'menu' ? root.clientWidth / (14 * app.settings.columns) : root.clientHeight;
      fit(root, content, Math.min(root.clientHeight, largest));
    }
    root.dataset.size = root.style.fontSize;
  };
  const observer = new ResizeObserver(() => {
    resized = true;
    update();
  });
  observer.observe(root);
  update();
  const timer = setInterval(update, 1_000);
  return () => {
    clearInterval(timer);
    observer.disconnect();
    root.remove();
  };
}

function build(node: Node | Drawing | string, app: DrawnApp): Element | Text {
  if (typeof node === 'string') return document.createTextNode(node);
  if (isDrawing(node)) return draw(node, app);
  const element = document.createElement('div');
  element.className = node.class
    .split(' ')
    .map((name) => `app-${name}`)
    .join(' ');
  element.append(...node.children.map((child) => build(child, app)));
  return element;
}

export function draw(
  { class: name, size, shapes }: Drawing,
  { settings }: { settings: { color: string; accent: string } },
): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', `app-${name}`);
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('aria-hidden', 'true');
  for (const { path, color, line } of shapes) {
    const element = document.createElementNS(SVG, 'path');
    const paint = color === 'text' ? settings.color : color === 'accent' ? settings.accent : color;
    element.setAttribute('d', path);
    element.setAttribute('fill', line === undefined ? paint : 'none');
    if (line !== undefined) {
      element.setAttribute('stroke', paint);
      element.setAttribute('stroke-width', String(line));
      element.setAttribute('stroke-linecap', 'round');
    }
    svg.append(element);
  }
  return svg;
}

/** For a phone to scan. The page around it decides how large it is. */
export const drawCode = (text: string): SVGSVGElement =>
  draw(qrCode(text), { settings: { color: '#000000', accent: '#000000' } });

/** The largest size of the letters with which everything fits. All other sizes follow from it. */
function fit(root: HTMLElement, content: HTMLElement, largest: number): void {
  const style = getComputedStyle(root);
  const inside = (size: number, before: string, after: string) =>
    size - parseFloat(before) - parseFloat(after);
  const height = inside(root.clientHeight, style.paddingTop, style.paddingBottom);
  let [low, high] = [1, Math.max(2, largest)];
  for (let step = 0; step < 14 && high - low > 0.25; step++) {
    const middle = (low + high) / 2;
    root.style.fontSize = `${middle}px`;
    // Half a pixel, because the browser rounds one of the two.
    const fits =
      content.offsetHeight <= height + 0.5 &&
      // What sticks out of a column is not seen in the width of the whole.
      [content, ...content.querySelectorAll('.app-line')].every(
        (element) => element.scrollWidth <= element.clientWidth + 0.5,
      );
    if (fits) low = middle;
    else high = middle;
  }
  root.style.fontSize = `${low}px`;
}

/** One long line that keeps moving. It is repeated, so that there is no gap at the end. */
function run(root: HTMLElement, content: HTMLElement, app: AppOf<'ticker'>, now: number): void {
  const part = build(box('part', tickerText(app)), app) as HTMLElement;
  for (const animation of content.getAnimations()) animation.cancel();
  content.replaceChildren(part);
  const width = part.offsetWidth;
  if (width === 0) return;
  const copies = Math.ceil(root.clientWidth / width) + 1;
  content.replaceChildren(...Array.from({ length: copies }, () => part.cloneNode(true)));
  const duration =
    (width / (parseFloat(root.style.fontSize) * TICKER_SPEED[app.settings.speed])) * 1_000;
  const animation = content.animate(
    [{ transform: 'translateX(0)' }, { transform: `translateX(${-width}px)` }],
    { duration, iterations: Infinity },
  );
  // By the clock, so that screens next to each other move together.
  animation.currentTime = now % duration;
}
