import type { AppOf, BrowseApp, CatalogData } from '@dsignos/contracts';
import { toLocal } from '@dsignos/scheduling';
import type { AppMoment } from './describe.js';
import { pricesNow } from './menu.js';
import { draw } from './mount.js';
import { box, type Drawing, isDrawing, type Node, type Place } from './node.js';
import { LOCALES, WORDS } from './words.js';

export interface Picture {
  mediaId: string;
  url: string;
}

export interface BrowseHost {
  /** Asked every second. */
  moment: () => AppMoment;
  /** The pages of an album in order, or the photos of a catalogue. */
  pictures: Picture[];
  /** How far the whole page is turned, in degrees clockwise. A finger does not know about that. */
  rotation?: number;
}

/** After this time without a touch, the next visitor starts at the beginning. */
export const IDLE_MS = 60_000;
/** How far a finger must move, as a part of the width. */
const SWIPE = 0.08;
/** How long to wait for a picture before the page turns anyway. */
const DECODE_LIMIT = 1_000;

const ARROWS = { back: 'M15 4L7 12L15 20', next: 'M9 4L17 12L9 20' };
const arrow = (direction: keyof typeof ARROWS): Drawing => ({
  ...{ class: 'arrow', size: 24 },
  shapes: [{ path: ARROWS[direction], color: 'text', line: 2.5 }],
});
const button = (
  name: string,
  press: Place,
  ...children: (Node | Drawing | string | null)[]
): Node => ({
  ...box(`button ${name}`, ...children),
  press,
});

type Categories = CatalogData['categories'];

/** What there is to see, without empty categories. */
function shownOf(app: AppOf<'catalog'>, { data }: AppMoment): Categories {
  if (data?.type !== 'catalog') return [];
  return data.categories
    .map(({ name, products }) => ({
      name,
      products: products.filter(({ soldOut }) => app.settings.soldOut === 'strike' || !soldOut),
    }))
    .filter(({ products }) => products.length > 0);
}

/** Whether there is anything to show. */
export const canBrowse = (app: BrowseApp, moment: AppMoment, pictures: Picture[]): boolean =>
  app.type === 'album' ? pictures.length > 0 : shownOf(app, moment).length > 0;

/** One category needs no page to choose it. */
function startOf(app: BrowseApp, moment: AppMoment): Place {
  if (app.type === 'album') return { page: 'picture', index: 0 };
  const [first, second] = shownOf(app, moment);
  return first && !second ? { page: 'products', category: first.name } : { page: 'categories' };
}

/** Null when this page is not there (any more). */
export function describePlace(
  app: BrowseApp,
  place: Place,
  moment: AppMoment,
  pictures: Picture[],
): Node | null {
  if (app.type === 'album') return place.page === 'picture' ? album(place.index, pictures) : null;
  return catalog(app, place, moment, pictures);
}

function album(index: number, pictures: Picture[]): Node | null {
  const picture = pictures[index];
  if (!picture) return null;
  const turn = (name: 'back' | 'next', to: number) =>
    pictures[to] ? button(name, { page: 'picture', index: to }, arrow(name)) : null;
  return box(
    'album',
    { ...box('page'), picture: picture.url },
    turn('back', index - 1),
    turn('next', index + 1),
    pictures.length > 1 ? box('count', `${index + 1} / ${pictures.length}`) : null,
  );
}

function catalog(
  app: AppOf<'catalog'>,
  place: Place,
  moment: AppMoment,
  pictures: Picture[],
): Node | null {
  const { data, now, timezone } = moment;
  const categories = shownOf(app, moment);
  if (data?.type !== 'catalog' || categories.length === 0) return null;
  const { language, title, showPrices, showAllergens } = app.settings;
  const words = WORDS[language];
  const local = toLocal(new Date(now), timezone);
  const euro = new Intl.NumberFormat(LOCALES[language], { style: 'currency', currency: 'EUR' });
  const photoOf = (id: string | null) => pictures.find(({ mediaId }) => mediaId === id)?.url;
  const photo = (url: string | undefined, name: string) =>
    url === undefined
      ? // Its first letter keeps the grid in order.
        box('photo letter', [...name][0] ?? '')
      : { ...box('photo'), picture: url };
  const head = (text: string, back: Place | null) =>
    box('head', back && button('back', back, arrow('back')), text ? box('head-title', text) : null);
  type Product = Categories[number]['products'][number];
  const pricesOf = (product: Product) => {
    if (product.soldOut) return box('gone', words.soldOut);
    if (!showPrices) return null;
    const { prices } = pricesNow(product, data.promotions, local);
    return box(
      'prices',
      ...prices.map(({ label, cents, was }) =>
        box(
          'price',
          label ? box('size', label) : null,
          was === null ? null : box('was', euro.format(was / 100)),
          box(was === null ? 'now' : 'now lower', euro.format(cents / 100)),
        ),
      ),
    );
  };

  if (place.page === 'categories') {
    return box(
      'catalog',
      head(title, null),
      box(
        'grid',
        ...categories.map(({ name, products }) =>
          button(
            'card',
            { page: 'products', category: name },
            photo(
              products.map(({ photoId }) => photoOf(photoId)).find((url) => url),
              name,
            ),
            box('card-name', name),
          ),
        ),
      ),
    );
  }
  if (place.page === 'picture') return null;
  const category = categories.find(({ name }) => name === place.category);
  if (!category) return null;
  const { name: inside, products } = category;
  if (place.page === 'products') {
    const back = categories.length > 1 ? ({ page: 'categories' } as const) : null;
    return box(
      'catalog',
      head(back ? inside : title || inside, back),
      box(
        'grid',
        ...products.map((product) =>
          button(
            product.soldOut ? 'card sold-out' : 'card',
            { page: 'product', category: inside, product: product.name },
            photo(photoOf(product.photoId), product.name),
            box('card-name', product.name),
            pricesOf(product),
          ),
        ),
      ),
    );
  }
  const index = products.findIndex(({ name }) => name === place.product);
  const product = products[index];
  if (!product) return null;
  const { name, description, allergens } = product;
  const { labels } = pricesNow(product, data.promotions, local);
  const turn = (direction: 'back' | 'next', to: number) => {
    const other = products[to];
    const press = { page: 'product', category: inside } as const;
    return other && button(direction, { ...press, product: other.name }, arrow(direction));
  };
  return box(
    'catalog',
    head(inside, { page: 'products', category: inside }),
    box(
      'product',
      photo(photoOf(product.photoId), name),
      box(
        product.soldOut ? 'facts sold-out' : 'facts',
        box('product-name', name),
        ...(product.soldOut || !showPrices ? [] : labels.map((label) => box('badge', label))),
        pricesOf(product),
        description ? box('about', description) : null,
        showAllergens && allergens === null ? box('ask', words.askAllergens) : null,
        showAllergens && allergens && allergens.length > 0
          ? box(
              'allergens',
              `${words.contains}: ${allergens.map((it) => words.allergens[it]).join(', ')}`,
            )
          : null,
      ),
    ),
    box('turn', turn('back', index - 1) ?? null, turn('next', index + 1) ?? null),
  );
}

/**
 * Draws a catalogue or album in this box, and lets people leaf through it. It goes back to the
 * beginning by itself. Customers' text only ever becomes text, never HTML.
 */
export function mountBrowse(
  parent: HTMLElement,
  app: BrowseApp,
  { moment, pictures, rotation = 0 }: BrowseHost,
): { remove: () => void; isInUse: () => boolean } {
  const { color, accent, background } = app.settings;
  const root = document.createElement('div');
  root.className = 'app-browse';
  root.style.color = color;
  root.style.setProperty('--app-accent', accent);
  if (background !== null) root.style.backgroundColor = background;
  // Scrolling is up to the browser, which thinks in the directions of the glass.
  if (rotation % 180 !== 0) root.style.touchAction = 'pan-x';
  parent.append(root);

  let place = startOf(app, moment());
  let shown = '';
  let touchedAt = -Infinity;
  let drawing = 0;
  const isInUse = () => performance.now() - touchedAt < IDLE_MS;

  /** Where somebody is, or where the beginning is by now. */
  const placeNow = (): Place => {
    if (isInUse() && describePlace(app, place, moment(), pictures)) return place;
    if (app.type === 'album' && app.settings.autoSeconds > 0) {
      const turns = Math.floor(moment().now / (app.settings.autoSeconds * 1_000));
      return { page: 'picture', index: turns % Math.max(1, pictures.length) };
    }
    return startOf(app, moment());
  };

  const update = async (direction = 0) => {
    const before = place;
    place = placeNow();
    const node = describePlace(app, place, moment(), pictures);
    const text = JSON.stringify(node);
    if (text === shown) return;
    shown = text;
    const turn = ++drawing;
    const content = node && build(node);
    if (content && app.type === 'album') {
      const picture = content.querySelector('img');
      const late = new Promise((resolve) => setTimeout(resolve, DECODE_LIMIT));
      await Promise.race([picture?.decode().catch(() => undefined), late]);
      if (turn !== drawing) return;
    }
    const isSame = JSON.stringify(before) === JSON.stringify(place);
    const scrolled = isSame ? (root.querySelector('.app-grid')?.scrollTop ?? 0) : 0;
    root.replaceChildren(...(content ? [content] : []));
    if (scrolled > 0) root.querySelector('.app-grid')?.scrollTo(0, scrolled);
    if (direction !== 0) {
      content?.animate(
        [{ opacity: 0.2, transform: `translateX(${direction * 6}%)` }, { opacity: 1 }],
        { duration: 220, easing: 'ease-out' },
      );
    }
  };
  const go = (to: Place, direction: number) => {
    touchedAt = performance.now();
    place = to;
    void update(direction);
  };

  function build(node: Node | Drawing | string): HTMLElement {
    if (typeof node === 'string' || isDrawing(node)) throw new Error('Not a box');
    const element = document.createElement('div');
    element.className = node.class
      .split(' ')
      .map((name) => `app-${name}`)
      .join(' ');
    const { picture, press } = node;
    if (picture !== undefined) {
      const image = new Image();
      // A grid can have hundreds of photos.
      if (app.type === 'catalog') image.loading = 'lazy';
      image.decoding = 'async';
      image.draggable = false;
      image.src = picture;
      element.append(image);
    }
    if (press) {
      element.setAttribute('role', 'button');
      const direction = element.classList.contains('app-back') ? -1 : 1;
      element.addEventListener('click', () => go(press, direction));
    }
    for (const child of node.children) {
      if (typeof child === 'string') element.append(child);
      else element.append(isDrawing(child) ? draw(child, app) : build(child));
    }
    return element;
  }

  // Leafing with a finger does the same as the arrows.
  let from: { x: number; y: number } | null = null;
  root.addEventListener('pointerdown', ({ clientX: x, clientY: y }) => {
    touchedAt = performance.now();
    from = { x, y };
  });
  root.addEventListener('pointerup', ({ clientX, clientY }) => {
    if (!from) return;
    const { x: dx, y: dy } = turnedBack(clientX - from.x, clientY - from.y, rotation);
    from = null;
    if (Math.abs(dx) < root.clientWidth * SWIPE || Math.abs(dx) < Math.abs(dy) * 2) return;
    const turns = root.querySelector('.app-turn, .app-album');
    turns?.querySelector<HTMLElement>(dx > 0 ? '.app-back' : '.app-next')?.click();
  });

  void update();
  const timer = setInterval(() => void update(), 1_000);
  return {
    isInUse,
    remove: () => {
      drawing++;
      clearInterval(timer);
      root.remove();
    },
  };
}

/** A movement over the glass, in the directions of a page that is turned clockwise. */
export function turnedBack(x: number, y: number, rotation: number): { x: number; y: number } {
  const [sin, cos] = [Math.sin((rotation * Math.PI) / 180), Math.cos((rotation * Math.PI) / 180)];
  return { x: x * cos + y * sin, y: y * cos - x * sin };
}
