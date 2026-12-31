import { afterEach, describe, expect, it } from 'vitest';
import { fieldsOf, networksOf, WifiSetup } from '../src/wifi.js';

const running: WifiSetup[] = [];
afterEach(async () => {
  for (const setup of running.splice(0)) await setup.stop();
});

/** A computer with one wifi device, and a router that knows one password. */
function computer({ isPaired = false, uptime = 60, cable = false } = {}) {
  const calls: string[] = [];
  const world = { time: 0, uptime, state: 'disconnected', connection: '', isPaired };
  const nmcli = (...args: string[]): Promise<string> => {
    const line = args.join(' ');
    if (line.endsWith(' device')) {
      const wired = cable ? 'eth0:ethernet:connected:Cable\n' : 'eth0:ethernet:unavailable:\n';
      return Promise.resolve(
        `${wired}wlan0:wifi:${world.state}:${world.connection}\nlo:loopback:unmanaged:\n`,
      );
    }
    if (line.includes('wifi list')) {
      return Promise.resolve('Bar\\: gasten:WPA2\n:WPA2\nBar\\: gasten:WPA2\nOpen & vrij:\n');
    }
    if (line.includes('IP4.ADDRESS')) return Promise.resolve('127.0.0.1/24\n');
    calls.push(line);
    if (line.includes('connection up')) {
      const added = calls.filter((call) => call.startsWith('connection add')).at(-1) ?? '';
      if (!added.includes('geheim123') && added.includes('psk')) {
        return Promise.reject(new Error('Command failed: with a password'));
      }
      Object.assign(world, { state: 'connected', connection: 'dsignos-wifi' });
    }
    return Promise.resolve('');
  };
  const setup = new WifiSetup({
    ...{ nmcli, port: 0, isPaired: () => world.isPaired },
    ...{ now: () => world.time, uptimeSeconds: () => world.uptime },
  });
  running.push(setup);
  const after = async (minutes: number) => {
    world.time += minutes * 60_000;
    await setup.step();
  };
  const send = (fields: Record<string, string>, headers: Record<string, string> = {}) =>
    fetch(setup.help?.url ?? '', { method: 'POST', body: new URLSearchParams(fields), headers });
  return { setup, world, calls, after, send };
}

describe('the output of nmcli', () => {
  it('has colons and backslashes in names', () => {
    expect(fieldsOf('a\\:b:c:\n\\\\:d')).toEqual([
      ['a:b', 'c', ''],
      ['\\', 'd'],
    ]);
  });

  it('gives every network once, without those that need a user name', () => {
    const text = 'A:WPA1 WPA2\nB:WPA3\nC:WPA2 802.1X\nA:WPA2\nD:\nE:WPA2 WPA3\n:WPA2\n';
    expect(networksOf(text)).toEqual([
      { ssid: 'A', security: 'wpa-psk' },
      { ssid: 'B', security: 'sae' },
      { ssid: 'D', security: null },
      { ssid: 'E', security: 'wpa-psk' },
    ]);
  });
});

describe('wifi with a phone', () => {
  it('offers a network, and joins the one that somebody chooses', async () => {
    const { setup, world, calls, after, send } = computer();
    await after(0);
    expect(setup.help).toBeNull();
    await after(1);
    const { ssid, password, url } = setup.help ?? {};
    expect(ssid).toMatch(/^DSignOS-\w{4}$/);
    expect(password).toMatch(/^\w{10}$/);
    expect(calls.at(-1)).toContain(`hotspot ifname wlan0 con-name dsignos-setup ssid ${ssid}`);

    const page = await (await fetch(url ?? '')).text();
    expect(page).toContain('<option value="Bar: gasten">');
    expect(page).toContain('<option value="Open &amp; vrij">');
    expect(page).not.toContain(password);
    const reply = await send({ network: 'Bar: gasten', password: 'geheim123' });
    expect(await reply.text()).toContain('Even geduld');
    expect(setup.help?.joining).toBe('Bar: gasten');
    await setup.step();
    expect(setup.help).toBeNull();
    expect(world.connection).toBe('dsignos-wifi');
    expect(calls.at(-1)).toBe('connection modify id dsignos-wifi-new connection.id dsignos-wifi');
    await after(10);
    expect(setup.help).toBeNull();
  }, 15_000);

  it('says that a password is wrong, and offers its network again', async () => {
    const { setup, after, send, calls } = computer();
    await after(0);
    await after(1);
    const first = setup.help?.ssid;
    await send({ network: '', name: 'Thuis', password: 'verkeerd' });
    await setup.step();
    expect(setup.help).toMatchObject({ failed: 'Thuis', joining: null });
    expect(setup.help?.ssid).not.toBe(first);
    expect(calls.find((call) => call.startsWith('connection add'))).toContain('hidden yes');
    expect(await (await fetch(setup.help?.url ?? '')).text()).toContain('Thuis lukte niet');
  }, 15_000);

  it('refuses what cannot be, and other websites', async () => {
    const { setup, after, send, calls } = computer();
    await after(0);
    await after(1);
    expect((await send({ network: 'Bar: gasten', password: 'kort' })).status).toBe(400);
    expect((await send({ network: '', name: '' })).status).toBe(400);
    const good = { network: 'Open & vrij' };
    expect((await send(good, { Origin: 'http://elders.test' })).status).toBe(403);
    expect(setup.help?.joining).toBeNull();
    expect(calls.some((call) => call.startsWith('connection add'))).toBe(false);
  });

  it('stays away with a cable, or when a paired device has been on for a while', async () => {
    for (const { setup, after } of [
      computer({ cable: true }),
      computer({ isPaired: true, uptime: 3_600 }),
    ]) {
      await after(0);
      await after(10);
      expect(setup.help).toBeNull();
    }
  });

  it('gives a paired device time, and the known network a chance in between', async () => {
    const { setup, after, calls } = computer({ isPaired: true });
    await after(0);
    await after(2);
    expect(setup.help).toBeNull();
    await after(1);
    expect(setup.help).not.toBeNull();
    await after(9);
    expect(setup.help).not.toBeNull();
    await after(1);
    expect(setup.help).toBeNull();
    expect(calls.at(-1)).toBe('connection delete id dsignos-setup');
    await after(0.5);
    expect(setup.help).toBeNull();
    await after(0.5);
    expect(setup.help).not.toBeNull();
  });
});
