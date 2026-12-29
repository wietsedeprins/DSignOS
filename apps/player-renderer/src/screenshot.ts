const LONGEST_SIDE = 1280;
const QUALITY = 0.8;

type Box = { x: number; y: number; width: number; height: number };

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

  const boxOf = (element: Element): Box => uprightBox(element, rotation, size);
  for (const scene of screen.querySelectorAll<HTMLElement>('.canvas')) {
    if (scene.style.visibility === 'hidden') continue;
    within(context, boxOf(scene), () => {
      fill(context, scene, boxOf(scene));
      for (const zone of scene.querySelectorAll('.zone')) {
        within(context, boxOf(zone), () => {
          for (const element of zone.children) drawContent(context, element, boxOf(element));
        });
      }
    });
  }
  for (const message of screen.querySelectorAll<HTMLElement>('#notice, #pairing')) {
    if (message.hidden) continue;
    fill(context, message, boxOf(message));
    const lines = message.children.length > 0 ? [...message.children] : [message];
    for (const line of lines) drawText(context, line, boxOf(line));
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('No picture'))),
      'image/jpeg',
      QUALITY,
    );
  });
}

/** Where an element is on the screen as people see it. The browser answers after the rotation. */
function uprightBox(
  element: Element,
  rotation: number,
  screen: { width: number; height: number },
): Box {
  const rect = element.getBoundingClientRect();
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

function drawContent(context: CanvasRenderingContext2D, element: Element, box: Box): void {
  if (element.classList.contains('waiting')) return;
  if (element instanceof HTMLImageElement) {
    drawMedia(context, element, element.naturalWidth, element.naturalHeight, box);
  } else if (element instanceof HTMLVideoElement) {
    drawMedia(context, element, element.videoWidth, element.videoHeight, box);
  } else {
    drawText(context, element, box);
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

function drawText(context: CanvasRenderingContext2D, element: Element, box: Box): void {
  const { fontWeight, fontSize, fontFamily, color } = getComputedStyle(element);
  context.font = `${fontWeight} ${fontSize} ${fontFamily}`;
  context.fillStyle = color;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  const lines: string[] = [];
  for (const word of (element.textContent ?? '').split(' ')) {
    const longer = `${lines.at(-1) ?? ''} ${word}`.trim();
    if (lines.length > 0 && context.measureText(longer).width <= box.width) {
      lines[lines.length - 1] = longer;
    } else lines.push(word);
  }
  const lineHeight = box.height / lines.length;
  lines.forEach((line, i) => {
    context.fillText(line, box.x + box.width / 2, box.y + lineHeight * (i + 0.5));
  });
}
