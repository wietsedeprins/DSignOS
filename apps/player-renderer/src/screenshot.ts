const LONGEST_SIDE = 1280;
const QUALITY = 0.8;

type Box = { x: number; y: number; width: number; height: number };
type Measure = (what: Element | Range) => Box;

/**
 * Draws what this page shows onto a picture. The page does it itself, so it works the same on every
 * device and needs no access to the desktop. It cannot see whether the television is on.
 */
export async function takeScreenshot(screen: HTMLElement, rotation: number): Promise<Blob> {
  // The picture is upright, also when the screen hangs on its side.
  const size = { width: screen.offsetWidth, height: screen.offsetHeight };
  const scale = Math.min(1, LONGEST_SIDE / Math.max(size.width, size.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(size.width * scale);
  canvas.height = Math.round(size.height * scale);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No canvas');
  context.fillStyle = '#000';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.scale(scale, scale);

  const boxOf: Measure = (what) => uprightBox(what.getBoundingClientRect(), rotation, size);
  for (const scene of screen.querySelectorAll<HTMLElement>('#stage > .canvas')) {
    if (scene.style.visibility !== 'hidden') drawCanvas(context, scene, boxOf);
  }
  for (const message of screen.querySelectorAll<HTMLElement>('#notice, #pairing')) {
    if (!message.hidden) drawElement(context, message, boxOf);
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('No picture'))),
      'image/jpeg',
      QUALITY,
    );
  });
}

/** A canvas with everything in its zones, which can be another canvas. */
function drawCanvas(context: CanvasRenderingContext2D, canvas: Element, boxOf: Measure): void {
  within(context, boxOf(canvas), () => {
    fill(context, canvas, boxOf(canvas));
    for (const zone of canvas.children) {
      within(context, boxOf(zone), () => {
        for (const element of zone.children) drawContent(context, element, boxOf);
      });
    }
  });
}

/** Where something is on the screen as people see it. The browser answers after the rotation. */
function uprightBox(
  rect: DOMRect,
  rotation: number,
  screen: { width: number; height: number },
): Box {
  const sideways = rotation % 180 !== 0;
  const [width, height] = sideways ? [rect.height, rect.width] : [rect.width, rect.height];
  const dx = rect.x + rect.width / 2 - innerWidth / 2;
  const dy = rect.y + rect.height / 2 - innerHeight / 2;
  const angle = (-rotation * Math.PI) / 180;
  const x = dx * Math.cos(angle) - dy * Math.sin(angle);
  const y = dx * Math.sin(angle) + dy * Math.cos(angle);
  return {
    x: screen.width / 2 + x - width / 2,
    y: screen.height / 2 + y - height / 2,
    ...{ width, height },
  };
}

function within(context: CanvasRenderingContext2D, box: Box, draw: () => void): void {
  context.save();
  context.beginPath();
  context.rect(box.x, box.y, box.width, box.height);
  context.clip();
  draw();
  context.restore();
}

function fill(context: CanvasRenderingContext2D, element: Element, box: Box): void {
  context.fillStyle = getComputedStyle(element).backgroundColor;
  context.fillRect(box.x, box.y, box.width, box.height);
}

function drawContent(context: CanvasRenderingContext2D, element: Element, boxOf: Measure): void {
  if (element.classList.contains('waiting')) return;
  if (element instanceof HTMLImageElement) {
    drawMedia(context, element, element.naturalWidth, element.naturalHeight, boxOf(element));
  } else if (element instanceof HTMLVideoElement) {
    drawMedia(context, element, element.videoWidth, element.videoHeight, boxOf(element));
  } else if (element instanceof HTMLElement && element.dataset.hidden !== undefined) {
    drawLabel(context, element.dataset.hidden, boxOf(element));
  } else if (element.classList.contains('layout-item')) {
    for (const canvas of element.children) drawCanvas(context, canvas, boxOf);
  } else {
    drawElement(context, element, boxOf);
  }
}

/** For what this page cannot see, such as a web page, and what must not leave the device: a camera. */
function drawLabel(context: CanvasRenderingContext2D, label: string, box: Box): void {
  context.fillStyle = '#27313d';
  context.fillRect(box.x, box.y, box.width, box.height);
  context.fillStyle = '#ffffff';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = `${Math.min(box.height / 8, box.width / 16)}px system-ui, sans-serif`;
  context.fillText(label, box.x + box.width / 2, box.y + box.height / 2, box.width * 0.9);
  context.textAlign = 'start';
}

/** Backgrounds, words and drawings. Our own pages use nothing else. */
function drawElement(context: CanvasRenderingContext2D, element: Element, boxOf: Measure): void {
  const style = getComputedStyle(element);
  context.save();
  context.globalAlpha *= Number(style.opacity);
  if (element instanceof HTMLImageElement) {
    const box = boxOf(element);
    within(context, box, () => {
      drawMedia(context, element, element.naturalWidth, element.naturalHeight, box);
    });
  } else if (element instanceof SVGSVGElement) {
    drawShapes(context, element, boxOf(element));
  } else {
    fill(context, element, boxOf(element));
    for (const child of element.childNodes) {
      if (child instanceof Text) drawText(context, child, style, boxOf);
      else if (child instanceof Element) drawElement(context, child, boxOf);
    }
  }
  context.restore();
}

function drawShapes(context: CanvasRenderingContext2D, svg: SVGSVGElement, box: Box): void {
  const { width, height } = svg.viewBox.baseVal;
  context.translate(box.x, box.y);
  context.scale(box.width / width, box.height / height);
  context.lineCap = 'round';
  for (const element of svg.querySelectorAll('path')) {
    const path = new Path2D(element.getAttribute('d') ?? '');
    const { fill, stroke, strokeWidth } = getComputedStyle(element);
    if (fill !== 'none') {
      context.fillStyle = fill;
      context.fill(path);
    }
    if (stroke !== 'none') {
      context.strokeStyle = stroke;
      context.lineWidth = parseFloat(strokeWidth);
      context.stroke(path);
    }
  }
}

function drawMedia(
  context: CanvasRenderingContext2D,
  element: HTMLImageElement | HTMLVideoElement,
  naturalWidth: number,
  naturalHeight: number,
  box: Box,
): void {
  if (naturalWidth === 0 || naturalHeight === 0) return;
  const choose = element.style.objectFit === 'cover' ? Math.max : Math.min;
  const scale = choose(box.width / naturalWidth, box.height / naturalHeight);
  const [width, height] = [naturalWidth * scale, naturalHeight * scale];
  const x = box.x + (box.width - width) / 2;
  const y = box.y + (box.height - height) / 2;
  context.drawImage(element, x, y, width, height);
}

/** Word by word, where the browser has put them. */
function drawText(
  context: CanvasRenderingContext2D,
  text: Text,
  { fontStyle, fontWeight, fontSize, fontFamily, color, textDecorationLine }: CSSStyleDeclaration,
  boxOf: Measure,
): void {
  context.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
  context.fillStyle = color;
  context.textBaseline = 'middle';
  const range = document.createRange();
  const draw = (start: number, end: number) => {
    range.setStart(text, start);
    range.setEnd(text, end);
    if (range.getClientRects().length > 1 && end - start > 1) {
      // A long word that is broken over two lines.
      for (let at = start; at < end; at++) draw(at, at + 1);
      return;
    }
    const box = boxOf(range);
    context.fillText(text.data.slice(start, end), box.x, box.y + box.height / 2, box.width + 1);
    if (textDecorationLine === 'line-through') {
      const thickness = Math.max(1, parseFloat(fontSize) / 14);
      context.fillRect(box.x, box.y + (box.height - thickness) / 2, box.width, thickness);
    }
  };
  for (const { index, 0: word } of text.data.matchAll(/\S+/g)) draw(index, index + word.length);
}
