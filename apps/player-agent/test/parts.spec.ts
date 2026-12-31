import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { PlaybackEvent } from '@dsignos/contracts';
import type {
  AdOffer,
  Manifest,
  OpenedContent,
  ScreenState,
  TvOrder,
} from '@dsignos/player-protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Clock } from '../src/clock.js';
import { readConfig } from '../src/config.js';
import { Program } from '../src/program.js';
import { parseRange, ScreenServer } from '../src/server.js';
import { defaultInterface, wifiSignal } from '../src/telemetry.js';

describe('configuration', () => {
  it('needs https, except for this machine', () => {
    const read = (server: string) => readConfig({ DSIGNOS_SERVER: server }).server;
    expect(read('https://192.168.1.2:8444/')).toBe('https://192.168.1.2:8444');
    expect(read('http://localhost:4000')).toBe('http://localhost:4000');
    expect(() => read('http://192.168.1.2')).toThrow('https');
    expect(() => readConfig({})).toThrow('DSIGNOS_SERVER');
  });

  it('never restarts a device or changes its network unless that was switched on', () => {
    const { allowReboot, wifiSetup } = readConfig({ DSIGNOS_SERVER: 'https://a.test' });
    expect([allowReboot, wifiSetup]).toEqual([false, false]);
  });
});

describe('program', () => {
  const [lunch, always] = [randomUUID(), randomUUID()];
  const [layoutId, playlistId] = [randomUUID(), randomUUID()];
  const media = (letter: string) => ({
    ...{ mediaId: randomUUID(), mimeType: 'video/mp4' as const, sha256: letter.repeat(64) },
    ...{ sizeBytes: 1, width: 1, height: 1 },
  });
  const zone = { name: 'Zone', x: 0, y: 0, width: 100, height: 100, fit: 'cover' as const };
  const manifest: Manifest = {
    ...{ schemaVersion: 1, playerId: randomUUID(), version: 1 },
    ...{ issuedAt: '2026-01-01T00:00:00.000Z', timezone: 'Europe/Brussels' },
    program: [
      {
        ...{ id: always, level: 'fallback', priority: 1, createdAt: '2026-01-01T00:00:00.000Z' },
        ...{ rule: null, content: { type: 'layout', id: layoutId } },
      },
      {
        ...{ id: lunch, level: 'scheduled', priority: 2, createdAt: '2026-01-01T00:00:00.000Z' },
        rule: {
          timezone: 'Europe/Brussels',
          // Half past eleven to two, in winter.
          ...{ startsAt: '2026-01-05T10:30:00.000Z', endsAt: '2026-01-05T13:00:00.000Z' },
          recurrence: { weekdays: [1, 2, 3, 4, 5], until: null },
        },
        content: { type: 'playlist', id: playlistId },
      },
    ],
    playlists: {
      [playlistId]: { schemaVersion: 1, items: [{ ...media('a'), durationMs: 5_000 }] },
    },
    layouts: {
      [layoutId]: {
        ...{ schemaVersion: 1, width: 1920, height: 1080, background: '#112233' },
        zones: [
          { ...zone, content: { type: 'media', media: media('b') } },
          { ...zone, content: { type: 'playlist', playlistId } },
          { ...zone, content: { type: 'app', app: 'clock' } },
        ],
      },
    },
  };
  const typeAt = (time: string) => new Program(manifest).at(Date.parse(time))?.content.type;

  it('follows the schedule offline, also when summer time begins', () => {
    expect(typeAt('2026-01-06T10:29:59Z')).toBe('layout');
    expect(typeAt('2026-01-06T10:30:00Z')).toBe('playlist');
    expect(typeAt('2026-01-06T13:00:00Z')).toBe('layout');
    // A Saturday.
    expect(typeAt('2026-01-10T11:00:00Z')).toBe('layout');
    // In summer, half past eleven is an hour earlier in UTC.
    expect(typeAt('2026-07-01T09:30:00Z')).toBe('playlist');
    expect(typeAt('2026-07-01T12:30:00Z')).toBe('layout');
  });

  it('turns a layout into zones, and gives only a full screen sound', () => {
    const program = new Program(manifest);
    const layout = program.at(Date.parse('2026-01-10T11:00:00Z'))?.content;
    expect(layout?.canvas).toEqual({ width: 1920, height: 1080, background: '#112233' });
    expect(layout?.zones.map(({ muted }) => muted)).toEqual([true, true, true]);
    expect(layout?.zones.map(({ items }) => items)).toMatchObject([
      [{ kind: 'video', durationMs: null }],
      [{ kind: 'video', durationMs: 5_000 }],
      // Published before clocks had settings.
      [{ kind: 'app', app: { type: 'clock', settings: { show: 'time' } } }],
    ]);
    const playlist = program.at(Date.parse('2026-01-06T11:00:00Z'))?.content;
    expect(playlist).toMatchObject({ canvas: null, zones: [{ muted: false }] });
  });

  it('puts texts and shapes between the zones, with the fonts of the customer', () => {
    const [font, sha256] = [randomUUID(), 'f'.repeat(64)];
    const text = {
      ...{ type: 'text' as const, text: 'Welkom', font, size: 80, bold: true, italic: false },
      ...{ color: '#ffffff', background: null, align: 'left' as const, vertical: 'top' as const },
    };
    const shape = {
      ...{ type: 'shape' as const, shape: 'ellipse' as const, color: '#ff0000' },
      ...{ opacity: 50, radius: 0 },
    };
    const { name, width, height } = zone;
    const layout = {
      ...{ schemaVersion: 1 as const, width: 1080, height: 1080, background: '#112233' },
      zones: [{ ...zone, content: { type: 'media' as const, media: media('b') } }],
      elements: [
        { ...{ at: 0, name, x: 1, y: 0, width, height }, element: shape },
        { ...{ at: 2, name, x: 2, y: 0, width, height }, element: text },
        {
          ...{ at: 3, name, x: 3, y: 0, width, height },
          element: { ...text, font: 'inter' as const },
        },
      ],
      fonts: [
        {
          ...{ mediaId: font, mimeType: 'font/woff2' as const, sha256 },
          ...{ sizeBytes: 10, width: 0, height: 0 },
        },
      ],
    };
    const program = new Program({ ...manifest, layouts: { [layoutId]: layout } });
    const zones = program.at(Date.parse('2026-01-10T11:00:00Z'))?.content.zones ?? [];
    expect(zones.map(({ items: [item] }) => item)).toMatchObject([
      { kind: 'element', element: shape, width, height, fontUrl: null },
      { kind: 'video' },
      { kind: 'element', element: text, fontUrl: `/media/${sha256}` },
      { kind: 'element', element: { font: 'inter' }, fontUrl: null },
    ]);
  });

  it('puts apps in their place, between advertisements too, and skips one it does not know', () => {
    const [clock, unknown] = [randomUUID(), randomUUID()];
    const settings = {
      ...{ language: 'nl', color: '#ffffff', accent: '#ffffff', background: null },
      ...{ face: 'digital', show: 'time', seconds: false, timezone: null, title: '' },
    };
    const [slot, item] = [{ placementId: randomUUID() }, { ...media('a'), durationMs: 5_000 }];
    const program = new Program({
      ...manifest,
      apps: {
        [clock]: { type: 'clock', settings: { ...settings, later: true } },
        [unknown]: { type: 'hologram', settings: {} },
      },
      playlists: {
        [playlistId]: {
          schemaVersion: 1,
          items: [item, item],
          // In the complete list: app, image, ad, unknown app, image, app.
          adSlots: [{ ...slot, before: 1 }],
          apps: [
            { at: 0, appId: clock, durationMs: 7_000 },
            { at: 3, appId: unknown, durationMs: 7_000 },
            { at: 5, appId: clock, durationMs: 8_000 },
          ],
        },
      },
      layouts: {
        [layoutId]: {
          ...{ schemaVersion: 1, width: 1920, height: 1080, background: '#112233' },
          zones: [{ ...zone, content: { type: 'media', media: media('b') } }],
          appZones: [
            { at: 0, ...zone, x: 5, appId: clock },
            { at: 2, ...zone, x: 6, appId: unknown },
          ],
        },
      },
    });
    const at = (time: string) => program.at(Date.parse(time))?.content.zones ?? [];
    const [full] = at('2026-01-06T11:00:00Z');
    expect(full?.items.map(({ kind }) => kind)).toEqual(['app', 'video', 'ad', 'video', 'app']);
    expect(full?.items[0]).toMatchObject({ appId: clock, durationMs: 7_000, app: { settings } });
    const zones = at('2026-01-10T11:00:00Z');
    expect(zones.map(({ items }) => items.map(({ kind }) => kind))).toEqual([
      ['app'],
      ['video'],
      [],
    ]);
    expect(zones[0]).toMatchObject({ x: 5, muted: true });
  });

  it('plays music behind what is planned, and makes everything else silent', () => {
    const [music, radio, page] = [randomUUID(), randomUUID(), randomUUID()];
    const song = (letter: string) => ({ ...media(letter), mimeType: 'audio/mp4' as const });
    const url = 'https://www.example.be/';
    const apps: Manifest['apps'] = {
      [music]: { type: 'music', settings: { mediaIds: [randomUUID()], shuffle: true } },
      [radio]: { type: 'radio', settings: { url } },
      [page]: { type: 'webpage', settings: { url, zoom: 100, top: 0, refreshMinutes: 0 } },
    };
    const at = (musicAppId: string, files = [song('d'), song('e')]) => {
      const list = manifest.playlists[playlistId]!;
      const items = [music, page].map((appId, at) => ({ at, appId, durationMs: 5_000 }));
      const program = new Program({
        ...{ ...manifest, apps, music: { [music]: files } },
        playlists: { [playlistId]: { ...list, apps: items, musicAppId } },
      });
      return program.at(Date.parse('2026-01-06T11:00:00Z'));
    };
    const urls = [`/media/${'d'.repeat(64)}`, `/media/${'e'.repeat(64)}`];
    expect(at(music)?.music).toEqual({ kind: 'tracks', urls, shuffle: true });
    expect(at(music)?.content.zones[0]).toMatchObject({
      muted: true,
      // Music itself is nothing to look at.
      items: [{ kind: 'app', appId: page }, { kind: 'video' }],
    });
    expect(at(radio)?.music).toEqual({ kind: 'radio', url });
    // Without anything to play, or with an app that it does not know, the videos keep their sound.
    for (const silent of [at(music, []), at(randomUUID())]) {
      expect(silent).toMatchObject({ music: null, content: { zones: [{ muted: false }] } });
    }
  });

  it('keeps playlists and layouts within a playlist, with their limits, and never goes round', () => {
    const [inner, inside] = [randomUUID(), randomUUID()];
    const evening = {
      ...{ weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '17:00', endTime: '19:00' },
      ...{ firstDate: null, lastDate: '2026-12-31' },
    };
    const always = { when: [], screenTags: [] };
    const limited = { type: 'media' as const, media: media('c'), durationMs: 2_000 };
    const program = new Program({
      ...manifest,
      playlists: {
        [playlistId]: {
          ...{ schemaVersion: 1, items: [{ ...media('a'), durationMs: 5_000 }] },
          ...{ shuffle: true, transition: 'fade' },
          more: [
            { at: 0, content: { type: 'playlist', playlistId: inner }, ...always },
            {
              ...{ at: 2, when: [evening], screenTags: [] },
              content: { type: 'layout', layoutId: inside, durationMs: 9_000 },
            },
          ],
        },
        [inner]: {
          ...{ schemaVersion: 1, items: [], transition: 'slide' },
          more: [
            { at: 0, content: limited, when: [evening], screenTags: [] },
            // The API refuses this. A player must not hang on it all the same.
            { at: 1, content: { type: 'playlist', playlistId }, ...always },
          ],
        },
      },
      layouts: {
        ...manifest.layouts,
        [inside]: {
          ...{ schemaVersion: 1, width: 1920, height: 1080, background: '#112233', zones: [] },
          limitedZones: [{ ...zone, at: 0, media: media('d'), when: [evening] }],
        },
      },
    });
    const content = program.at(Date.parse('2026-01-06T11:00:00Z'))?.content;
    expect(content?.zones).toMatchObject([
      {
        ...{ shuffle: true, transition: 'fade' },
        items: [
          { kind: 'list', id: inner },
          { kind: 'video', durationMs: 5_000 },
          { kind: 'layout', id: inside, durationMs: 9_000, when: [evening] },
        ],
      },
    ]);
    expect(content?.lists).toMatchObject({
      [inner]: { shuffle: false, items: [{ when: [evening] }] },
    });
    expect(content?.lists[inner]?.items).toHaveLength(1);
    expect(content?.layouts[inside]?.zones).toMatchObject([
      { muted: true, items: [{ kind: 'video', durationMs: null, when: [evening] }] },
    ]);
  });

  describe('with touch and buttons', () => {
    const [detail, gone, album] = [randomUUID(), randomUUID(), randomUUID()];
    const canvas = { schemaVersion: 1 as const, width: 1920, height: 1080, background: '#112233' };
    const show = (id: string) => ({
      type: 'show' as const,
      content: { type: 'layout' as const, id },
    });
    const press = (type: 'back' | 'home') => ({ type });
    const picture = media('e');
    const settings = {
      ...{ language: 'nl', color: '#ffffff', accent: '#ffffff', background: null },
      ...{ mediaIds: [picture.mediaId], autoSeconds: 0 },
    };
    const part = { ...zone, content: { type: 'media' as const, media: media('b') } };
    const trigger = { id: randomUUID(), code: 'F13', seconds: 20, content: show(detail).content };
    const touchable: Manifest = {
      ...manifest,
      apps: { [album]: { type: 'album', settings } },
      pictures: { [album]: [picture] },
      triggers: [trigger, { ...trigger, id: randomUUID(), content: show(gone).content }],
      layouts: {
        [layoutId]: {
          ...{ ...canvas, idleSeconds: 90 },
          zones: [
            { ...part, action: show(detail) },
            { ...part, action: show(gone) },
            { ...part, action: press('home') },
            part,
          ],
        },
        [detail]: {
          ...{ ...canvas, zones: [{ ...part, action: press('back') }] },
          appZones: [{ at: 1, ...zone, appId: album }],
        },
      },
    };
    const NOW = Date.parse('2026-01-10T11:00:00Z');

    it('does nothing for what was not published', () => {
      const program = new Program(touchable);
      const content = program.at(NOW)?.content;
      expect(content?.idleMs).toBe(90_000);
      expect(content?.zones.map(({ action }) => action)).toEqual([
        ...[show(detail), null, press('home'), null],
      ]);
      expect(program.triggers).toEqual([trigger]);
      expect(program.open(show(gone).content, NOW)).toBeNull();
    });

    it('opens what is not planned, with its pictures and without advertisements', () => {
      const url = `/media/${picture.sha256}`;
      expect(new Program(touchable).open(show(detail).content, NOW)).toMatchObject({
        ...{ type: 'layout', id: detail, idleMs: 60_000 },
        zones: [
          { action: press('back') },
          { items: [{ kind: 'app', pictures: [{ mediaId: picture.mediaId, url }] }] },
        ],
      });
      const list = manifest.playlists[playlistId]!;
      const withAds = { ...list, adSlots: [{ before: 0, placementId: randomUUID() }] };
      const program = new Program({ ...touchable, playlists: { [playlistId]: withAds } });
      const kinds = program
        .open({ type: 'playlist', id: playlistId }, NOW)
        ?.zones[0]?.items.map(({ kind }) => kind);
      expect(kinds).toEqual(['video']);
    });
  });

  it('leaves out in sync what would differ between screens', () => {
    const list = manifest.playlists[playlistId]!;
    const adSlots = [{ before: 0, placementId: randomUUID() }];
    const at = (sync: Manifest['sync']) =>
      new Program({
        ...{ ...manifest, sync },
        playlists: { [playlistId]: { ...list, adSlots, shuffle: true } },
      }).at(Date.parse('2026-01-06T11:00:00Z'));
    const wall = { columns: 2, rows: 1, column: 1, row: 0, gap: 0.02 };
    const [alone, together, inWall] = [at(undefined), at({ wall: null }), at({ wall })];
    const kinds = [alone, together].map((now) => now?.content.zones[0]?.items.map((i) => i.kind));
    expect(kinds).toEqual([['ad', 'video'], ['video']]);
    expect([alone, together].map((now) => now?.content.zones[0]?.shuffle)).toEqual([true, false]);
    expect([alone, together, inWall].map((now) => now?.sync)).toEqual([
      ...[null, { wall: null }, { wall }],
    ]);
    // The page starts again when only the place in the wall changes.
    expect(together?.key).not.toBe(inWall?.key);
  });

  it('refuses a manifest that refers to something it does not hold', () => {
    expect(() => new Program({ ...manifest, playlists: {} })).toThrow('does not hold');
  });
});

describe('local server', () => {
  let directory: string;
  let server: ScreenServer;
  let address: string;
  const played: PlaybackEvent[] = [];
  const state = { build: 'one' } as ScreenState;
  const offer = { eventId: 'one' } as AdOffer;
  const CONTENT = { type: 'layout', id: '0a5a8d5e-7f1c-4f0e-9d5c-1a2b3c4d5e6f' } as const;
  const opened = { manifestVersion: 3 } as OpenedContent;
  const order: TvOrder = {
    ...{ wanted: 'off', how: 'cec', hdmi: null, controlled: true, revision: 1 },
  };
  const answers: (string | null)[] = [];
  const sha256 = 'c'.repeat(64);

  beforeAll(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'dsignos-'));
    await writeFile(path.join(directory, 'index.html'), '<p>page</p>');
    await writeFile(path.join(directory, 'video'), '0123456789');
    await writeFile(path.join(directory, 'secret.db'), 'secret');
    server = new ScreenServer(
      {
        state: () => state,
        media: (id) =>
          id === sha256 ? { file: path.join(directory, 'video'), mimeType: 'video/mp4' } : null,
        pulse: () => undefined,
        silence: () => null,
        played: (event) => played.push(event),
        tv: () => order,
        tvAnswer: (answer) => answers.push(answer),
        ad: ({ zone }) => (zone === 0 ? offer : null),
        open: ({ id }) => (id === CONTENT.id ? opened : null),
      },
      directory,
    );
    address = await server.listen(0);
  });
  afterAll(async () => {
    server.close();
    await rm(directory, { recursive: true });
  });

  it('gives the page and nothing around it', async () => {
    const page = await fetch(address);
    expect(await page.text()).toBe('<p>page</p>');
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
    for (const other of ['/secret.db', '/..%2fsecret.db', '/none.js', '/media/x', '/api/none']) {
      expect((await fetch(address + other)).status).toBe(404);
    }
  });

  it('tells what the television must do, and hears what it says', async () => {
    expect(await (await fetch(`${address}/api/tv`)).json()).toEqual(order);
    const tell = async (answer: string) =>
      (
        await fetch(`${address}/api/tv`, {
          ...{ method: 'POST', headers: { 'Content-Type': 'application/json' } },
          body: JSON.stringify({ answer }),
        })
      ).status;
    expect([await tell('off'), await tell('perhaps')]).toEqual([204, 400]);
    expect(answers).toEqual(['off']);
  });

  it('answers its own page, and never a web page that is shown inside it', async () => {
    const status = async (site: string) =>
      (await fetch(`${address}/api/health`, { headers: { 'Sec-Fetch-Site': site } })).status;
    expect(await status('same-origin')).toBe(200);
    expect(await status('cross-site')).toBe(403);
    expect(await status('same-site')).toBe(403);
  });

  it('sends parts of a video', async () => {
    const get = (range?: string) =>
      fetch(`${address}/media/${sha256}`, { headers: range ? { Range: range } : {} });
    const all = await get();
    expect([all.status, all.headers.get('content-type')]).toEqual([200, 'video/mp4']);
    expect(await all.text()).toBe('0123456789');
    const part = await get('bytes=2-4');
    expect([part.status, part.headers.get('content-range')]).toEqual([206, 'bytes 2-4/10']);
    expect(await part.text()).toBe('234');
    expect((await get('bytes=10-')).status).toBe(416);
    expect(parseRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 });
    expect(parseRange('bytes=5-99', 10)).toEqual({ start: 5, end: 9 });
  });

  it('accepts events only in the right form', async () => {
    const post = (body: string, type = 'application/json') =>
      fetch(`${address}/api/playback`, {
        method: 'POST',
        headers: { 'Content-Type': type },
        body,
      }).then(({ status }) => status);
    expect(await post('{}')).toBe(400);
    expect(await post('nonsense')).toBe(400);
    expect(await post('{}', 'text/plain')).toBe(415);
    expect(await post(`"${'x'.repeat(100_000)}"`)).toBe(413);
    expect(played).toEqual([]);
  });

  it('answers which advertisement comes next, or that there is none', async () => {
    const ask = async (request: object) => {
      const response = await fetch(`${address}/api/ad`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
      });
      return response.ok ? response.json() : response.status;
    };
    const request = { placementId: randomUUID(), key: 'key', zone: 0 };
    expect(await ask(request)).toEqual(offer);
    expect(await ask({ ...request, zone: 1 })).toBeNull();
    expect(await ask({ ...request, placementId: 'x' })).toBe(400);
  });

  it('opens what a visitor asks for', async () => {
    const ask = async (body: object) => {
      const response = await fetch(`${address}/api/open`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return response.ok ? response.json() : response.status;
    };
    expect(await ask(CONTENT)).toEqual(opened);
    expect(await ask({ ...CONTENT, id: randomUUID() })).toBeNull();
    expect(await ask({ ...CONTENT, type: 'app' })).toBe(400);
  });

  it('gets a screenshot from the page, and from nobody else', async () => {
    const stream = await fetch(`${address}/api/events`);
    const reader = stream.body?.pipeThrough(new TextDecoderStream()).getReader();
    await reader?.read();
    const picture = server.screenshot();
    const id = /event: screenshot\ndata: (\S+)/.exec((await reader?.read())?.value ?? '')?.[1];
    const send = (name: string, type = 'image/jpeg') =>
      fetch(`${address}/api/screenshot/${name}`, {
        method: 'POST',
        headers: { 'Content-Type': type },
        body: 'picture',
      }).then(({ status }) => status);
    expect(await send(randomUUID())).toBe(404);
    expect(await send(id ?? '', 'text/plain')).toBe(415);
    expect(await send(id ?? '')).toBe(204);
    expect((await picture).toString()).toBe('picture');
    expect(await send(id ?? '')).toBe(404);
    await reader?.cancel();
  });

  it('tells the page about a change', async () => {
    const stream = await fetch(`${address}/api/events`);
    const reader = stream.body?.pipeThrough(new TextDecoderStream()).getReader();
    expect((await reader?.read())?.value).toContain('"build":"one"');
    state.build = 'two';
    server.refresh();
    expect((await reader?.read())?.value).toContain('"build":"two"');
    await reader?.cancel();
  });
});

describe('the exact time', () => {
  it('comes from the fastest answer, and stays the same without a reason to change', async () => {
    const clock = new Clock();
    let question = 0;
    await clock.tune(async () => {
      const time = Date.now() + 5_000;
      // The way back takes long, except once.
      if (++question !== 3) await new Promise((resolve) => setTimeout(resolve, 60));
      return time;
    });
    expect(clock.isPrecise).toBe(true);
    const { offsetMs } = clock;
    expect(Math.abs(offsetMs - 5_000)).toBeLessThan(20);
    expect(clock.offsetMs).toBe(offsetMs);
    clock.relax();
    expect(clock.offsetMs).toBe(0);
  });

  it('is not trusted any more when the server says something else', async () => {
    const clock = new Clock();
    await clock.tune(() => Promise.resolve(Date.now() + 5_000));
    clock.learn(new Date(Date.now() + 4_000).toUTCString());
    expect(clock.isPrecise).toBe(true);
    clock.learn(new Date(Date.now() + 3_600_000).toUTCString());
    expect(clock.isPrecise).toBe(false);
    expect(Math.abs(clock.offsetMs - 3_600_000)).toBeLessThan(2_000);
  });
});

it('reads the network details of Linux', () => {
  const routes = 'Iface\tDestination\tGateway\nwlan0\t0011A8C0\t0\nwlan0\t00000000\t0111A8C0\n';
  expect(defaultInterface(routes)).toBe('wlan0');
  expect(defaultInterface('')).toBeNull();
  expect(wifiSignal(' face | status\n wlan0: 0000   56.  -54.  -256', 'wlan0')).toBe(80);
  expect(wifiSignal('', 'eth0')).toBeUndefined();
});
