/**
 * What an app looks like at one moment, as plain data. Comparing it shows whether anything changed,
 * and tests can read it without a browser.
 */
export interface Node {
  class: string;
  children: (Node | Drawing | string)[];
  /** The address of a picture in it. Only in what people can leaf through. */
  picture?: string;
  /** Where a touch leads, in the same. */
  press?: Place;
}

/** What somebody looks at in a catalogue or an album. Names, because the data can change meanwhile. */
export type Place =
  | { page: 'categories' }
  | { page: 'products'; category: string }
  | { page: 'product'; category: string; product: string }
  | { page: 'picture'; index: number };

/** A picture of shapes only, because the screenshot of a player redraws it by hand. */
export interface Drawing {
  class: string;
  /** Width and height of the drawing, which starts at 0, 0. */
  size: number;
  shapes: Shape[];
}

export interface Shape {
  path: string;
  /** `text` and `accent` follow the colours of the app. */
  color: string;
  /** Draws a line of this width instead of filling the shape. */
  line?: number;
}

export const box = (name: string, ...children: (Node | Drawing | string | null)[]): Node => ({
  class: name,
  children: children.filter((child): child is Node | Drawing | string => Boolean(child)),
});

export const isDrawing = (node: Node | Drawing): node is Drawing => 'shapes' in node;

/** All the text in it, in order. */
export function textOf(node: Node | Drawing | string): string {
  if (typeof node === 'string') return node;
  if (isDrawing(node)) return '';
  return node.children.map(textOf).filter(Boolean).join(' ');
}
