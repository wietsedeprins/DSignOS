import type { Location, Moment, PlayerDetail, ScreenGroup } from '@dsignos/contracts';
import { openManifest } from '@dsignos/player-protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOwner, detail, Device, newPlayer, offerFor } from './support/device.js';
import { bodyOf, type Client, Harness } from './support/harness.js';

let harness: Harness;
beforeAll(async () => {
  harness = await Harness.start();
});
afterAll(() => harness.stop());

const HOURS = {
  week: [{ weekdays: [2, 3, 4, 5, 6], startTime: '10:00', endTime: '01:00' }],
  holidays: 'closed',
  exceptions: [{ name: 'Verlof', firstDate: '2027-02-01', lastDate: '2027-02-10', periods: [] }],
};
const [{ name: _, ...VACATION }] = HOURS.exceptions as [(typeof HOURS.exceptions)[number]];
const OWN = { week: [], holidays: 'usual', exceptions: [] };
const NIGHT = { startTime: '02:00', endTime: '06:00' };
const WHEN = {
  ...{ weekdays: [5], startTime: '20:00', endTime: '23:00', firstDate: null, lastDate: null },
};

/** A place with one paired screen in a group, and what its device receives. */
async function withScreen() {
  const { tenantId, owner } = await createOwner(harness);
  const place = await bodyOf<Location>(
    owner.post('/locations', { name: 'Zaak', timezone: 'Europe/Lisbon' }).expect(201),
  );
  const group = await bodyOf<ScreenGroup>(owner.post('/screen-groups', { name: 'Bar' }));
  const player = await newPlayer(owner, { locationId: place.id, screenGroupId: group.id });
  const { code, credential, manifestKey } = await offerFor(harness);
  await owner.post(`/players/${player.id}/pair`, { code }).expect(200);
  const device = new Device(harness, credential);
  const manifest = async () => {
    const reply = await device.call('get', '/manifest').expect(200);
    return openManifest((reply.body as { manifest: never }).manifest, manifestKey);
  };
  return { tenantId, owner, place, group, player, device, manifest };
}

const moment = (targets: object[], changes: object = {}) => ({
  ...{ name: 'Match', action: { type: 'input', hdmi: 2 }, when: WHEN, enabled: true, targets },
  ...changes,
});
const create = (client: Client, input: object) =>
  bodyOf<Moment>(client.post('/moments', input).expect(201));

describe('opening hours', () => {
  it('reach the screens of the place, and nothing changes without them', async () => {
    const { owner, place, player, manifest } = await withScreen();
    expect(place).toMatchObject({ openingHours: null, downloadHours: null, restartAt: null });
    const before = await manifest();
    expect(before).not.toHaveProperty('device');

    const changes = { openingHours: HOURS, downloadHours: NIGHT, restartAt: '05:00' };
    const saved = await bodyOf<Location>(owner.patch(`/locations/${place.id}`, changes));
    expect(saved).toMatchObject(changes);
    const after = await manifest();
    expect(after.version).toBeGreaterThan(before.version);
    expect(after.timezone).toBe('Europe/Lisbon');
    expect(after.device).toEqual({
      // Without the names, which are for people.
      hours: { ...HOURS, exceptions: [VACATION] },
      ...{ tvOff: 'cec', moments: [], downloadHours: NIGHT, restartAt: '05:00' },
    });

    const change = (input: object) => owner.patch(`/players/${player.id}`, input).expect(200);
    await change({ screenHours: { mode: 'always' }, tvOff: 'black' });
    expect((await manifest()).device).toMatchObject({ hours: null, tvOff: 'black' });
    await change({ screenHours: { mode: 'own', hours: OWN } });
    expect((await manifest()).device?.hours).toEqual(OWN);
    expect(await detail(owner, player.id)).toMatchObject({
      ...{ screenHours: { mode: 'own', hours: OWN }, tvOff: 'black' },
      ...{ tv: null, waitsForNight: false },
    });

    await change({ screenHours: { mode: 'location' }, tvOff: 'cec' });
    // Another change of the place leaves them alone.
    await owner.patch(`/locations/${place.id}`, { name: 'Bar' }).expect(200);
    expect((await manifest()).device?.hours).not.toBeNull();
    const none = { openingHours: null, downloadHours: null, restartAt: null };
    await owner.patch(`/locations/${place.id}`, none).expect(200);
    expect(await manifest()).not.toHaveProperty('device');
  });

  it('refuse what cannot be', async () => {
    const { owner, place, player } = await withScreen();
    const [week] = HOURS.week;
    for (const openingHours of [
      { ...HOURS, week: [{ ...week, weekdays: [] }] },
      { ...HOURS, week: [{ ...week, startTime: '25:00' }] },
      { ...HOURS, holidays: 'sometimes' },
      { ...HOURS, exceptions: [{ ...VACATION, lastDate: '2027-01-01' }] },
    ]) {
      await owner.patch(`/locations/${place.id}`, { openingHours }).expect(400);
    }
    const same = { downloadHours: { startTime: '02:00', endTime: '02:00' } };
    await owner.patch(`/locations/${place.id}`, same).expect(400);
    await owner.patch(`/locations/${place.id}`, { restartAt: '5 uur' }).expect(400);
    await owner.patch(`/players/${player.id}`, { screenHours: { mode: 'own' } }).expect(400);
    await owner.patch(`/players/${player.id}`, { tvOff: 'throw' }).expect(400);
  });
});

describe('moments', () => {
  it('reach the screens and groups that they are for, the oldest first', async () => {
    const { owner, group, player, manifest } = await withScreen();
    const other = await newPlayer(owner, { name: 'Keuken' });
    const louder = { action: { type: 'volume', volume: 80 }, name: 'Avond' };
    const [match, loud] = [
      await create(owner, moment([{ type: 'screen_group', id: group.id }])),
      await create(owner, moment([{ type: 'player', id: player.id }], louder)),
    ];
    await create(owner, moment([{ type: 'player', id: other.id }]));
    expect((await manifest()).device?.moments).toEqual([
      { id: match.id, action: { type: 'input', hdmi: 2 }, when: WHEN },
      { id: loud.id, action: louder.action, when: WHEN },
    ]);
    const list = await bodyOf<Moment[]>(owner.get('/moments').expect(200));
    expect(list.map(({ name }) => name)).toEqual(['Avond', 'Match', 'Match']);
    expect(list[0]?.targets).toEqual([{ type: 'player', id: player.id, name: 'Toog' }]);

    const off = moment([{ type: 'player', id: player.id }], { ...louder, enabled: false });
    await owner.put(`/moments/${loud.id}`, off).expect(200);
    await owner.delete(`/moments/${match.id}`).expect(204);
    expect(await manifest()).not.toHaveProperty('device');
    await owner.delete(`/moments/${match.id}`).expect(404);
  });

  it('refuse what cannot be, and more than a hundred', async () => {
    const { tenantId, owner, player } = await withScreen();
    const target = { type: 'player', id: player.id };
    for (const wrong of [
      moment([]),
      moment([target, target]),
      moment([target], { action: { type: 'input', hdmi: 9 } }),
      moment([target], { action: { type: 'volume', volume: 101 } }),
    ]) {
      await owner.post('/moments', wrong).expect(400);
    }
    const data = { tenantId, name: 'M', action: { type: 'volume', volume: 1 }, when: WHEN };
    await harness.db.moment.createMany({ data: Array.from({ length: 100 }, () => data) });
    await owner.post('/moments', moment([target])).expect(409);
  });

  it('are for people who may plan', async () => {
    const { tenantId, player } = await withScreen();
    const viewer = await harness.member(tenantId, 'viewer');
    await viewer.get('/moments').expect(200);
    await viewer.post('/moments', moment([{ type: 'player', id: player.id }])).expect(403);
  });
});

describe('a television', () => {
  it('goes on and off on command, of which only the last counts', async () => {
    const { owner, group, player, device } = await withScreen();
    const send = (type: string) => owner.post(`/players/${player.id}/commands`, { type });
    await send('tv_off').expect(201);
    await owner.post(`/screen-groups/${group.id}/commands`, { type: 'tv_on' }).expect(201);
    await send('refresh').expect(201);
    const reply = await device.beat().expect(200);
    const { commands } = reply.body as { commands: { type: string }[] };
    expect(commands.map(({ type }) => type)).toEqual(['tv_on', 'refresh']);
    await send('tv_auto').expect(201);
  });

  it('says what it does', async () => {
    const { owner, player, device } = await withScreen();
    const tv = { wanted: 'off', byHand: true, answer: 'on' } as const;
    await device.beat({ tv, waitsForNight: true }).expect(200);
    const found: PlayerDetail = await detail(owner, player.id);
    expect(found).toMatchObject({ tv, waitsForNight: true });
  });
});
