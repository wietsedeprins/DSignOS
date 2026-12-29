import { randomUUID } from 'node:crypto';
import type {
  CalendarEntry,
  DefaultContent,
  Playlist,
  PlaylistDetail,
  ProgramSegment,
  Schedule,
  ScheduleCheck,
  ScheduleDetail,
} from '@dsignos/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bodyOf, type Client, Harness } from './support/harness.js';

let harness: Harness;
beforeAll(async () => {
  harness = await Harness.start();
});
afterAll(() => harness.stop());

async function published(tenantId: string, client: Client, name = 'Lunch'): Promise<string> {
  const { id } = await bodyOf<Playlist>(client.post('/playlists', { name }).expect(201));
  const items = [{ mediaId: await harness.readyMedia(tenantId) }];
  await client.patch(`/playlists/${id}`, { items }).expect(200);
  await client.post(`/playlists/${id}/publish`).expect(200);
  return id;
}

/** A tenant with a group of one screen, one screen without a group, and published content. */
async function setUp() {
  const tenantId = await harness.createTenant();
  const owner = await harness.member(tenantId, 'owner');
  const group = await harness.db.screenGroup.create({ data: { tenantId, name: 'Vitrine' } });
  const addPlayer = async (name: string, data: object = {}) =>
    (await harness.db.player.create({ data: { tenantId, name, ...data } })).id;
  return {
    ...{ tenantId, owner, group: group.id, addPlayer },
    window: await addPlayer('Raam', { screenGroupId: group.id }),
    bar: await addPlayer('Toog'),
    playlist: await published(tenantId, owner),
  };
}
type Setup = Awaited<ReturnType<typeof setUp>>;

const EVERY_DAY = { weekdays: [1, 2, 3, 4, 5, 6, 7], until: null };

/** Lunch, every day of 2031, on the screen without a group. */
const input = (setup: Setup, changes: object = {}) => ({
  name: 'Lunch',
  content: { type: 'playlist', id: setup.playlist },
  timezone: 'Europe/Brussels',
  start: '2031-01-01T11:30',
  end: '2031-01-01T14:00',
  recurrence: EVERY_DAY,
  targets: [{ type: 'player', id: setup.bar }],
  ...changes,
});

const create = (setup: Setup, changes: object = {}) =>
  bodyOf<ScheduleDetail>(setup.owner.post('/schedules', input(setup, changes)).expect(201));

async function plays(setup: Setup, player: string, from: string, to: string) {
  const path = `/players/${player}/program?from=${from}&to=${to}`;
  const segments = await bodyOf<ProgramSegment[]>(setup.owner.get(path).expect(200));
  return segments.map(({ startsAt, endsAt, playing }) =>
    [startsAt.slice(11, 16), endsAt.slice(11, 16), playing?.level, playing?.content.name].join(' '),
  );
}

describe('schedules', () => {
  it('keep local times, and store UTC', async () => {
    const setup = await setUp();
    const saved = await create(setup, { start: '2031-07-01T11:30', end: '2031-07-01T14:00' });
    expect(saved).toMatchObject({
      ...{ start: '2031-07-01T11:30', end: '2031-07-01T14:00', recurrence: EVERY_DAY },
      ...{ startsAt: '2031-07-01T09:30:00.000Z', endsAt: '2031-07-01T12:00:00.000Z' },
      ...{ level: 'scheduled', priority: 2, enabled: true, finished: false, warnings: [] },
      content: { type: 'playlist', id: setup.playlist, name: 'Lunch' },
      targets: [{ type: 'player', id: setup.bar, name: 'Toog' }],
    });
    const changed = await bodyOf<ScheduleDetail>(
      setup.owner
        .patch(`/schedules/${saved.id}`, {
          recurrence: { weekdays: [5, 1, 5], until: '2031-12-31' },
          targets: [{ type: 'screen_group', id: setup.group }],
        })
        .expect(200),
    );
    expect(changed).toMatchObject({
      ...{ name: 'Lunch', start: '2031-07-01T11:30' },
      recurrence: { weekdays: [1, 5], until: '2031-12-31' },
      targets: [{ type: 'screen_group', id: setup.group, name: 'Vitrine' }],
    });
    await setup.owner.delete(`/schedules/${saved.id}`).expect(204);
    await setup.owner.get(`/schedules/${saved.id}`).expect(404);
  });

  it('refuse times that make no sense', async () => {
    const setup = await setUp();
    const refuse = (changes: object) =>
      setup.owner.post('/schedules', input(setup, changes)).expect(400);
    await refuse({ end: '2031-01-01T11:30' });
    await refuse({ end: null });
    await refuse({ end: '2031-01-02T11:31' });
    await refuse({ start: '2031-02-30T11:30', end: '2031-03-02T12:00' });
    await refuse({ timezone: '+01:00' });
    await refuse({ recurrence: { weekdays: [], until: null } });
    await refuse({ recurrence: { weekdays: [1], until: '2030-12-31' } });
    await refuse({ targets: [] });
    // Summer time begins on 30 March 2031.
    await refuse({ start: '2031-03-30T02:30', end: '2031-03-30T05:00' });
    const { id } = await create(setup);
    await setup.owner.patch(`/schedules/${id}`, { end: '2031-01-01T09:00' }).expect(400);
  });

  it('only plan content that was published, on screens that exist', async () => {
    const setup = await setUp();
    const { owner } = setup;
    const draft = await bodyOf<Playlist>(owner.post('/playlists', { name: 'Concept' }));
    const content = { type: 'playlist', id: draft.id };
    await owner.post('/schedules', input(setup, { content })).expect(409);
    const scope = { type: 'tenant' };
    await owner.put('/default-content', { scope, content }).expect(409);
    const nothing = { type: 'layout', id: setup.playlist };
    await owner.post('/schedules', input(setup, { content: nothing })).expect(400);
    const targets = [{ type: 'screen_group', id: setup.bar }];
    await owner.post('/schedules', input(setup, { targets })).expect(400);
  });

  it('keep their content from being deleted', async () => {
    const setup = await setUp();
    const { id } = await create(setup);
    await setup.owner.delete(`/playlists/${setup.playlist}`).expect(409);
    const { usedIn } = await bodyOf<PlaylistDetail>(
      setup.owner.get(`/playlists/${setup.playlist}`),
    );
    expect(usedIn).toEqual([{ type: 'schedule', id, name: 'Lunch' }]);
    await setup.owner.delete(`/schedules/${id}`).expect(204);
    await setup.owner.delete(`/playlists/${setup.playlist}`).expect(204);
  });

  it('survive when a screen or group is deleted', async () => {
    const setup = await setUp();
    const { id } = await create(setup, { targets: [{ type: 'screen_group', id: setup.group }] });
    await setup.owner.delete(`/screen-groups/${setup.group}`).expect(204);
    const schedule = await bodyOf<ScheduleDetail>(setup.owner.get(`/schedules/${id}`).expect(200));
    expect(schedule).toMatchObject({ targets: [], warnings: [{ type: 'no_screens' }] });
  });
});

describe('warnings', () => {
  it('name an overlap on a shared screen, and who wins', async () => {
    const setup = await setUp();
    const { owner, tenantId, group, window } = setup;
    const content = { type: 'playlist', id: await published(tenantId, owner, 'Happy hour') };
    const lunch = await create(setup, { targets: [{ type: 'screen_group', id: group }] });
    const targets = [{ type: 'player', id: window }];
    const [start, end] = ['2031-01-06T13:00', '2031-01-06T18:00'];
    const other = input(setup, { name: 'Happy hour', content, targets, start, end });
    const check = async (schedule: object, id?: string) =>
      (await bodyOf<ScheduleCheck>(owner.post('/schedules/check', { id, schedule }).expect(200)))
        .warnings;

    const [warning] = await check(other);
    expect(warning).toEqual({
      type: 'overlap',
      schedule: { id: lunch.id, name: 'Lunch' },
      firstAt: '2031-01-06T12:00:00.000Z',
      wins: true,
      screens: ['Raam'],
    });
    // Another priority, level, screen, time or the same content is no problem.
    expect(await check({ ...other, priority: 3 })).toEqual([]);
    expect(await check({ ...other, level: 'emergency' })).toEqual([]);
    expect(await check({ ...other, targets: [{ type: 'player', id: setup.bar }] })).toEqual([]);
    expect(await check({ ...other, start: '2031-01-06T14:00' })).toEqual([]);
    expect(await check({ ...other, content: input(setup).content })).toEqual([]);

    const saved = await create(setup, other);
    expect(saved.warnings).toEqual([warning]);
    const older = await bodyOf<ScheduleDetail>(owner.get(`/schedules/${lunch.id}`));
    expect(older.warnings).toMatchObject([{ schedule: { id: saved.id }, wins: false }]);
    // The screen shows what the warning says.
    expect(await plays(setup, window, '2031-01-06T11:00:00Z', '2031-01-06T14:00:00Z')).toEqual([
      '11:00 12:00 scheduled Lunch',
      '12:00 14:00 scheduled Happy hour',
    ]);
    await owner.patch(`/schedules/${lunch.id}`, { enabled: false }).expect(200);
    expect(await check(other, saved.id)).toEqual([]);
  });

  it('name screens where the clock differs', async () => {
    const setup = await setUp();
    const at = (timezone: string) =>
      harness.db.location.create({ data: { tenantId: setup.tenantId, name: 'X', timezone } });
    const [lisbon, paris] = [await at('Europe/Lisbon'), await at('Europe/Paris')];
    const targets = [
      { type: 'player', id: await setup.addPlayer('Lissabon', { locationId: lisbon.id }) },
      { type: 'player', id: await setup.addPlayer('Parijs', { locationId: paris.id }) },
    ];
    const { warnings } = await create(setup, { targets });
    expect(warnings).toEqual([{ type: 'other_timezone', screens: ['Lissabon'] }]);
  });

  it('say when nothing is left to play', async () => {
    const setup = await setUp();
    const past = { start: '2020-01-01T10:00', end: '2020-01-01T11:00', recurrence: null };
    const saved = await create(setup, past);
    expect(saved).toMatchObject({ finished: true, warnings: [{ type: 'finished' }] });
  });
});

describe('the calendar', () => {
  it('keeps the clock time when summer time begins, and filters by screen', async () => {
    const setup = await setUp();
    const calendar = async (query: string) =>
      (
        await bodyOf<CalendarEntry[]>(setup.owner.get(`/schedules/calendar?${query}`).expect(200))
      ).map(({ name, startsAt }) => `${name} ${startsAt.slice(5, 16)}`);
    await create(setup);
    const targets = [{ type: 'screen_group', id: setup.group }];
    await create(setup, {
      ...{ name: 'Eenmalig', recurrence: null, targets },
      ...{ start: '2031-03-29T20:00', end: '2031-03-30T04:00' },
    });
    await create(setup, { name: 'Uit', enabled: false });
    const weekend = 'from=2031-03-28T23:00:00Z&to=2031-03-30T22:00:00Z';
    expect(await calendar(weekend)).toEqual([
      'Lunch 03-29T10:30',
      'Eenmalig 03-29T19:00',
      'Lunch 03-30T09:30',
    ]);
    expect(await calendar(`${weekend}&playerId=${setup.window}`)).toEqual(['Eenmalig 03-29T19:00']);
    const { owner } = setup;
    await owner.get('/schedules/calendar').expect(400);
    await owner.get(`/schedules/calendar?${weekend}&playerId=${randomUUID()}`).expect(404);
    await owner
      .get('/schedules/calendar?from=2031-01-01T00:00:00Z&to=2031-03-01T00:00:00Z')
      .expect(400);
  });
});

describe('what a screen plays', () => {
  it('follows emergency, scheduled, default and fallback', async () => {
    const setup = await setUp();
    const { tenantId, owner, window, bar, group } = setup;
    const day = ['2031-01-06T00:00:00Z', '2031-01-07T00:00:00Z'] as const;
    expect(await plays(setup, window, ...day)).toEqual(['00:00 00:00  ']);

    const content = async (name: string) => ({
      type: 'playlist',
      id: await published(tenantId, owner, name),
    });
    const setDefault = async (scope: object, name: string) =>
      bodyOf<DefaultContent>(
        owner.put('/default-content', { scope, content: await content(name) }).expect(200),
      );
    await setDefault({ type: 'tenant' }, 'Huisstijl');
    expect(await plays(setup, window, ...day)).toEqual(['00:00 00:00 fallback Huisstijl']);
    await setDefault({ type: 'screen_group', id: group }, 'Groep');
    expect(await plays(setup, window, ...day)).toEqual(['00:00 00:00 default Groep']);
    expect(await plays(setup, bar, ...day)).toEqual(['00:00 00:00 fallback Huisstijl']);
    await setDefault({ type: 'player', id: window }, 'Eerste keuze');
    const all = await setDefault({ type: 'player', id: window }, 'Raam');
    expect(all).toHaveLength(3);

    const targets = [{ type: 'screen_group', id: group }];
    await create(setup, { targets });
    await create(setup, {
      ...{ name: 'Brand', level: 'emergency', priority: 1, content: await content('Brand') },
      ...{ start: '2031-01-06T13:00', end: null, recurrence: null, targets },
    });
    expect(await plays(setup, window, ...day)).toEqual([
      '00:00 10:30 default Raam',
      '10:30 12:00 scheduled Lunch',
      '12:00 00:00 emergency Brand',
    ]);
    expect(await plays(setup, bar, ...day)).toEqual(['00:00 00:00 fallback Huisstijl']);

    const scope = { type: 'player', id: window };
    await owner.put('/default-content', { scope, content: null }).expect(200);
    expect((await plays(setup, window, ...day))[0]).toBe('00:00 10:30 default Groep');
  });
});

describe('access', () => {
  it('stops at the border of a tenant', async () => {
    const [a, b] = [await setUp(), await setUp()];
    const { id } = await create(b);
    const range = 'from=2031-01-01T00:00:00Z&to=2031-01-02T00:00:00Z';
    const calls = (client: Client) => [
      client.get(`/schedules/${id}`),
      client.patch(`/schedules/${id}`, { enabled: false }),
      client.delete(`/schedules/${id}`),
      client.get(`/players/${b.bar}/program?${range}`),
      client.get(`/schedules/calendar?${range}&playerId=${b.bar}`),
      client.post('/schedules/check', { id, schedule: input(a) }),
    ];
    for (const call of calls(a.owner)) await call.expect(404);
    for (const call of calls(a.owner.inTenant(b.tenantId))) await call.expect(403);
    expect(await bodyOf(a.owner.get('/schedules'))).toMatchObject({ items: [] });
    expect(await bodyOf(a.owner.get(`/schedules/calendar?${range}`))).toEqual([]);

    // Neither content nor screens of the other tenant can be used.
    const content = { type: 'playlist', id: b.playlist };
    await a.owner.post('/schedules', input(a, { content })).expect(400);
    for (const target of [
      { type: 'player', id: b.bar },
      { type: 'screen_group', id: b.group },
    ]) {
      await a.owner.post('/schedules', input(a, { targets: [target] })).expect(400);
      const own = { type: 'playlist', id: a.playlist };
      await a.owner.put('/default-content', { scope: target, content: own }).expect(400);
    }
    await a.owner.put('/default-content', { scope: { type: 'tenant' }, content }).expect(400);
    const after = await bodyOf<Schedule>(b.owner.get(`/schedules/${id}`).expect(200));
    expect(after.enabled).toBe(true);
  });

  it.each([
    ['owner', 200, true, true],
    ['admin', 200, true, true],
    ['editor', 200, true, false],
    ['viewer', 200, false, false],
    ['advertiser', 403, false, false],
  ] as const)('of %s matches the role', async (role, read, manage, emergency) => {
    const setup = await setUp();
    const client = await harness.member(setup.tenantId, role);
    const range = 'from=2031-01-01T00:00:00Z&to=2031-01-02T00:00:00Z';
    const normal = await create(setup);
    const alarm = await create(setup, { level: 'emergency' });
    for (const path of [
      ...['/schedules', `/schedules/${alarm.id}`, `/schedules/calendar?${range}`],
      ...['/default-content', `/players/${setup.bar}/program?${range}`],
    ]) {
      await client.get(path).expect(read);
    }
    const planned = (status: number) => (manage ? status : 403);
    const urgent = (status: number) => (emergency ? status : 403);
    await client.post('/schedules', input(setup)).expect(planned(201));
    await client.post('/schedules/check', { schedule: input(setup) }).expect(planned(200));
    await client.patch(`/schedules/${normal.id}`, { enabled: false }).expect(planned(200));
    const scope = { type: 'tenant' };
    await client.put('/default-content', { scope, content: null }).expect(planned(200));

    await client.post('/schedules', input(setup, { level: 'emergency' })).expect(urgent(201));
    await client.patch(`/schedules/${normal.id}`, { level: 'emergency' }).expect(urgent(200));
    await client.patch(`/schedules/${alarm.id}`, { level: 'scheduled' }).expect(urgent(200));
    await client.delete(`/schedules/${alarm.id}`).expect(urgent(204));
    const last = await create(setup);
    await client.delete(`/schedules/${last.id}`).expect(planned(204));
  });
});
