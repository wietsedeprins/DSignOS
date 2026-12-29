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
