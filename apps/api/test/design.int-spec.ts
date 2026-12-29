import { randomUUID } from 'node:crypto';
import {
  type Brand,
  type ErrorEnvelope,
  type Layout,
  type LayoutDetail,
  type LayoutSnapshot,
  MAX_ELEMENTS,
  MAX_ZONES,
  type Media,
  type MediaDetail,
  type MediaFolder,
  type Page,
  type PhotoPage,
  type SaveZone,
  type ShapeElement,
  type TextElement,
} from '@dsignos/contracts';
import { MediaStorage, uploadKey } from '@dsignos/server-kit';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { API_ENV, type ApiEnv } from '../src/env.js';
import { bodyOf, type Client, Harness } from './support/harness.js';

let harness: Harness;
beforeAll(async () => {
  harness = await Harness.start();
});
afterAll(() => harness.stop());

async function newTeam() {
  const tenantId = await harness.createTenant();
  return {
    tenantId,
    owner: await harness.member(tenantId, 'owner'),
    editor: await harness.member(tenantId, 'editor'),
  };
}

const text = (changes: Partial<TextElement> = {}): TextElement => ({
  ...{ type: 'text', text: 'Dagsoep', font: 'inter', size: 80, bold: true, italic: false },
  ...{ color: '#ffffff', background: null, align: 'left', vertical: 'top', ...changes },
});
const line: ShapeElement = {
  ...{ type: 'shape', shape: 'rectangle', color: '#ff0000', opacity: 100, radius: 0 },
};
const zone = (changes: Partial<SaveZone> = {}): SaveZone => ({
  ...{ name: 'Tekst', x: 0, y: 0, width: 400, height: 100, fit: 'contain' },
  ...{ lock: 'none', action: null, content: text(), ...changes },
});
const SIZE = { name: 'Bord', width: 1920, height: 1080 };

const create = (client: Client, body: object = {}) =>
  bodyOf<Layout>(client.post('/layouts', { ...SIZE, ...body }).expect(201));
const read = (client: Client, id: string) =>
  bodyOf<LayoutDetail>(client.get(`/layouts/${id}`).expect(200));
const font = (tenantId: string) =>
  harness.readyMedia(tenantId, { name: 'Huis', mimeType: 'font/woff2', width: 0, height: 0 });

describe('texts and shapes', () => {
  it('are published in a list of their own, with the fonts that they need', async () => {
    const { tenantId, owner } = await newTeam();
    const [picture, own] = [await harness.readyMedia(tenantId), await font(tenantId)];
    const zones = [
      zone({ name: 'Lijn', height: 4, content: line }),
      zone({ name: 'Foto', content: { type: 'media', id: picture } }),
      zone({ content: text({ font: own }) }),
    ];
    const { id } = await create(owner, { width: 1080, height: 1080, zones });
    expect(await read(owner, id)).toMatchObject({
      ...{ width: 1080, zoneCount: 3 },
      zones: [zones[0], { name: 'Foto', content: { media: { id: picture } } }, zones[2]],
    });
    await owner.post(`/layouts/${id}/publish`).expect(200);
    const row = await harness.db.layoutVersion.findFirstOrThrow({ where: { layoutId: id } });
    const snapshot = row.snapshot as unknown as LayoutSnapshot;
    expect(snapshot.zones.map(({ name }) => name)).toEqual(['Foto']);
    expect(snapshot.elements).toMatchObject([
      { at: 0, element: line },
      { at: 2, element: text({ font: own }) },
    ]);
    expect(snapshot.fonts).toMatchObject([{ mediaId: own, mimeType: 'font/woff2' }]);
    expect(row.mediaIds.sort()).toEqual([picture, own].sort());

    const { usedIn } = await bodyOf<MediaDetail>(owner.get(`/media/${own}`).expect(200));
    expect(usedIn).toEqual([{ type: 'layout', id, name: 'Bord' }]);
    await owner.delete(`/media/${own}`).expect(409);
  });

  it('can be a layout by themselves', async () => {
    const { owner } = await newTeam();
    const { id } = await create(owner, { zones: [zone()] });
    const published = await bodyOf<LayoutDetail>(owner.post(`/layouts/${id}/publish`).expect(200));
    expect(published).toMatchObject({ hasChanges: false, published: { version: 1 } });
  });

  it('are refused when they make no sense', async () => {
    const { tenantId, owner } = await newTeam();
    const save = (...zones: object[]) => owner.post('/layouts', { ...SIZE, zones });
    const picture = await harness.readyMedia(tenantId);
    await save(zone({ content: text({ font: picture }) })).expect(400);
    await save(zone({ content: text({ font: randomUUID() }) })).expect(400);
    await save(zone({ content: text({ color: 'red; background: url(x)' }) })).expect(400);
    await save(zone({ content: { type: 'media', id: await font(tenantId) } })).expect(400);
    await save(zone({ height: 4, content: { type: 'media', id: picture } })).expect(400);
    await save(...Array<object>(MAX_ELEMENTS).fill(zone())).expect(201);
    await save(...Array<object>(MAX_ELEMENTS + 1).fill(zone())).expect(400);
    await save(...Array<object>(MAX_ZONES + 1).fill(zone({ content: null }))).expect(400);
    await owner.post('/layouts', { ...SIZE, width: 10 }).expect(400);
  });
});

describe('templates and locks', () => {
  it('let an editor fill in a copy, but not change the design', async () => {
    const { tenantId, owner, editor } = await newTeam();
    const logo = await harness.readyMedia(tenantId);
    const zones = [
      zone({ name: 'Logo', lock: 'all', content: { type: 'media', id: logo } }),
      zone({ name: 'Titel', lock: 'place' }),
      zone({ name: 'Vrij' }),
    ];
    const source = await create(owner, { background: '#112233', zones });
    const make = (client: Client, id: string, body: object) =>
      client.post(`/layouts/${id}/copy`, body);
    await make(editor, source.id, { name: 'Huis', isTemplate: true }).expect(403);
    const template = await bodyOf<Layout>(
      make(owner, source.id, { name: 'Huis', isTemplate: true }).expect(201),
    );
    expect(template).toMatchObject({ isTemplate: true, name: 'Huis', zoneCount: 3 });
    await owner.post(`/layouts/${template.id}/publish`).expect(409);
    await editor.patch(`/layouts/${template.id}`, { name: 'X' }).expect(403);
    await editor.delete(`/layouts/${template.id}`).expect(403);

    const { id } = await bodyOf<Layout>(make(editor, template.id, { name: 'Mei' }).expect(201));
    const copy = await read(editor, id);
    expect(copy).toMatchObject({
      ...{ isTemplate: false, background: '#112233' },
      zones: [{ lock: 'all', content: { media: { id: logo } } }, zones[1], zones[2]],
    });
    const save = (changes: object) => editor.patch(`/layouts/${id}`, changes);
    const [first, second, third] = zones as [SaveZone, SaveZone, SaveZone];
    await save({ background: '#000000' }).expect(403);
    await save({ zones: [second, third] }).expect(403);
    await save({ zones: [first, { ...second, x: 1 }] }).expect(403);
    await save({ zones: [{ ...first, lock: 'none' }, second] }).expect(403);
    await save({ zones: [...zones, zone({ lock: 'place' })] }).expect(403);
    const filled = { ...second, content: text({ text: 'Mosselen' }) };
    await save({ name: 'Juni', zones: [first, filled, zone({ x: 9 })] }).expect(200);
    await editor.post(`/layouts/${id}/publish`).expect(200);
    // Whoever manages the design can change everything.
    await owner.patch(`/layouts/${id}`, { zones: [], background: '#000000' }).expect(200);
    await owner.delete(`/layouts/${template.id}`).expect(204);
  });

  it('cannot be made by an editor', async () => {
    const { editor } = await newTeam();
    await editor.post('/layouts', { ...SIZE, zones: [zone({ lock: 'all' })] }).expect(403);
    await editor.post('/layouts', { ...SIZE, zones: [zone()] }).expect(201);
  });
});

describe('the house style', () => {
  it('is for everybody to use, and for few to change', async () => {
    const { tenantId, owner, editor } = await newTeam();
    const [logo, own] = [await harness.readyMedia(tenantId), await font(tenantId)];
    const empty = await bodyOf<Brand>(editor.get('/brand').expect(200));
    expect(empty).toMatchObject({ colors: [], logo: null, bodyFont: 'inter' });
    const style = { colors: ['#aa0000'], logoId: logo, headingFont: own, bodyFont: 'lora' };
    await editor.put('/brand', style).expect(403);
    await owner.put('/brand', { ...style, colors: ['#aa0000', '#aa0000'] }).expect(400);
    await owner.put('/brand', { ...style, logoId: own }).expect(400);
    const saved = await bodyOf<Brand>(owner.put('/brand', style).expect(200));
    expect(saved).toMatchObject({ colors: ['#aa0000'], logo: { id: logo }, headingFont: own });
    for (const id of [logo, own]) {
      const { usedIn } = await bodyOf<MediaDetail>(owner.get(`/media/${id}`).expect(200));
      expect(usedIn).toEqual([{ type: 'brand', id: tenantId, name: null }]);
      await owner.delete(`/media/${id}`).expect(409);
    }
  });

  it('keeps fonts apart from other media', async () => {
    const { tenantId, owner, editor } = await newTeam();
    const own = await font(tenantId);
    const list = async (query = '') =>
      (await bodyOf<Page<Media>>(owner.get(`/media${query}`).expect(200))).items;
    expect(await list()).toEqual([]);
    expect(await list('?kind=font')).toMatchObject([{ id: own, kind: 'font' }]);
    const upload = { name: 'F', mimeType: 'font/ttf', sizeBytes: 100 };
    await editor.post('/media', upload).expect(403);
    await owner.post('/media', upload).expect(201);
    await owner.post('/media', { ...upload, sizeBytes: 6 * 1024 * 1024 }).expect(400);
    await editor.delete(`/media/${own}`).expect(404);
    await owner.post('/media/move', { ids: [own], folderId: null }).expect(404);
    await owner.delete(`/media/${own}`).expect(204);
  });
});

describe('folders', () => {
  const add = (client: Client, name: string, parentId: string | null = null) =>
    bodyOf<MediaFolder>(client.post('/media-folders', { name, parentId }).expect(201));

  it('hold media and other folders', async () => {
    const { tenantId, editor } = await newTeam();
    const [summer, menus] = [await add(editor, 'Zomer'), await add(editor, 'Menu')];
    const inside = await add(editor, 'Menu', summer.id);
    const [a, b] = [await harness.readyMedia(tenantId), await harness.readyMedia(tenantId)];
    await editor.post('/media/move', { ids: [a], folderId: inside.id }).expect(204);
    const ids = async (folder: string) =>
      (await bodyOf<Page<Media>>(editor.get(`/media?folder=${folder}`).expect(200))).items.map(
        ({ id }) => id,
      );
    expect(await ids(inside.id)).toEqual([a]);
    expect(await ids('none')).toEqual([b]);
    const all = await bodyOf<MediaFolder[]>(editor.get('/media-folders').expect(200));
    expect(all.find(({ id }) => id === inside.id)).toEqual({ ...inside, mediaCount: 1 });

    await editor.post('/media-folders', { name: 'MENU', parentId: null }).expect(409);
    const change = (id: string, body: object) => editor.put(`/media-folders/${id}`, body);
    await change(inside.id, { name: 'Menu', parentId: null }).expect(409);
    await change(summer.id, { name: 'Zomer', parentId: inside.id }).expect(400);
    await change(summer.id, { name: 'Zomer', parentId: summer.id }).expect(400);
    await change(summer.id, { name: 'Zomer 2027', parentId: menus.id }).expect(200);

    await editor.delete(`/media-folders/${summer.id}`).expect(409);
    await editor.delete(`/media-folders/${inside.id}`).expect(409);
    // What was deleted does not keep the folder.
    await editor.delete(`/media/${a}`).expect(204);
    for (const { id } of [inside, summer, menus]) {
      await editor.delete(`/media-folders/${id}`).expect(204);
    }
  });

  it('are not too deep, also after a move', async () => {
    const { editor } = await newTeam();
    let parent: string | null = null;
    for (const name of ['1', '2', '3', '4', '5']) parent = (await add(editor, name, parent)).id;
    await editor.post('/media-folders', { name: '6', parentId: parent }).expect(400);
    const outer = await add(editor, 'Buiten');
    const [first] = await bodyOf<MediaFolder[]>(editor.get('/media-folders').expect(200));
    await editor.put(`/media-folders/${first?.id}`, { name: '1', parentId: outer.id }).expect(400);
  });

  it('move everything or nothing', async () => {
    const { tenantId, editor } = await newTeam();
    const other = await newTeam();
    const { id: folderId } = await add(editor, 'F');
    const [own, theirs] = [
      await harness.readyMedia(tenantId),
      await harness.readyMedia(other.tenantId),
    ];
    await editor.post('/media/move', { ids: [own, theirs], folderId }).expect(404);
    expect(await harness.db.mediaAsset.count({ where: { folderId } })).toBe(0);
  });
});

describe('free photos', () => {
  const PHOTO = {
    ...{ id: 7, width: 6000, height: 4000, photographer: 'An Peeters', alt: 'Soep' },
    url: 'https://www.pexels.com/photo/7/',
    src: {
      original: 'https://images.pexels.com/photos/7/soep.jpeg',
      medium: 'https://images.pexels.com/photos/7/soep.jpeg?h=350',
    },
  };
  /** Answers instead of Pexels. Everything else, such as storage, is real. */
  function pretend(photo: object = PHOTO) {
    harness.app.get<{ PEXELS_API_KEY?: string }>(API_ENV).PEXELS_API_KEY = 'secret-key';
    const real = globalThis.fetch;
    const asked: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const { hostname, href, pathname } = new URL(input);
      if (!hostname.endsWith('pexels.com')) return real(input, init);
      asked.push(href);
      if (hostname === 'images.pexels.com') return Promise.resolve(new Response('a picture'));
      expect(new Headers(init?.headers).get('Authorization')).toBe('secret-key');
      const body = pathname.endsWith('/search') ? { photos: [photo], next_page: 'x' } : photo;
      return Promise.resolve(Response.json(body));
    });
    return asked;
  }
  afterEach(() => {
    vi.restoreAllMocks();
    delete harness.app.get<Partial<ApiEnv>>(API_ENV).PEXELS_API_KEY;
  });

  it('are off without a key', async () => {
    const { editor } = await newTeam();
    const { error } = await bodyOf<ErrorEnvelope>(editor.get('/photos?search=soep').expect(503));
    expect(error.code).toBe('PHOTOS_OFF');
  });

  it('can be found and copied, with the name of the photographer', async () => {
    const { tenantId, editor } = await newTeam();
    const asked = pretend();
    const found = await bodyOf<PhotoPage>(
      editor.get('/photos?search=soep&orientation=landscape').expect(200),
    );
    expect(found).toMatchObject({
      hasMore: true,
      photos: [{ id: 7, description: 'Soep', photographer: 'An Peeters', url: PHOTO.url }],
    });
    const media = await bodyOf<Media>(editor.post('/photos/import', { id: 7 }).expect(202));
    expect(media).toMatchObject({ name: 'Soep', status: 'processing', kind: 'image' });
    expect(asked.at(-1)).toMatch(/^https:\/\/images\.pexels\.com\/photos\/7\/soep\.jpeg\?/);
    const size = await harness.app
      .get(MediaStorage)
      .sizeOf(uploadKey({ tenantId, assetId: media.id }));
    expect(size).toBe('a picture'.length);
    const { credit } = await bodyOf<MediaDetail>(editor.get(`/media/${media.id}`).expect(200));
    expect(credit).toEqual({ name: 'An Peeters', url: PHOTO.url });
  });

  it('are never fetched from anywhere else', async () => {
    const { editor } = await newTeam();
    const asked = pretend({
      ...PHOTO,
      src: { ...PHOTO.src, original: 'https://intern.example/geheim' },
    });
    await editor.post('/photos/import', { id: 7 }).expect(503);
    expect(asked).toHaveLength(1);
  });
});
