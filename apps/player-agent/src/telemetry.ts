import { readFileSync } from 'node:fs';
import { statfs } from 'node:fs/promises';
import os from 'node:os';
import type { Telemetry } from '@dsignos/contracts';

/** Null on a computer that does not have this file, such as a Mac during development. */
function read(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

export function temperature(): number | null {
  const value = Number(read('/sys/class/thermal/thermal_zone0/temp') ?? NaN);
  return Number.isFinite(value) ? Math.round(value / 100) / 10 : null;
}

/** The interface that leads to the internet, from the routing table of Linux. */
export function defaultInterface(routes: string): string | null {
  for (const line of routes.split('\n').slice(1)) {
    const [name, destination] = line.split('\t');
    if (name && destination === '00000000') return name;
  }
  return null;
}

/** `wlan0: 0000   58.  -52.  -256 ...`: the first number is the quality, from 0 to 70. */
export function wifiSignal(wireless: string, name: string): number | undefined {
  const quality = new RegExp(`^\\s*${name}:\\s+\\S+\\s+(\\d+)`, 'm').exec(wireless)?.[1];
  return quality === undefined
    ? undefined
    : Math.min(100, Math.round((Number(quality) / 70) * 100));
}

function network(): Telemetry['network'] {
  const name = defaultInterface(read('/proc/net/route') ?? '');
  const addresses = os.networkInterfaces();
  const candidates = name ? (addresses[name] ?? []) : Object.values(addresses).flat();
  const localIp = candidates.find((it) => it && !it.internal && it.family === 'IPv4')?.address;
  const signalPercent = name ? wifiSignal(read('/proc/net/wireless') ?? '', name) : undefined;
  const type =
    signalPercent !== undefined || name?.startsWith('wl')
      ? 'wifi'
      : name && /^(eth|en)/.test(name)
        ? 'ethernet'
        : 'other';
  return {
    type,
    ...(signalPercent !== undefined && { signalPercent }),
    ...(localIp !== undefined && { localIp }),
  };
}

export async function measure(
  stateDir: string,
  softwareVersion: string,
  current: Pick<
    Telemetry,
    'state' | 'manifestVersion' | 'playing' | 'volume' | 'problem' | 'tv' | 'waitsForNight'
  >,
): Promise<Telemetry> {
  const { bavail, blocks, bsize } = await statfs(stateDir);
  const model = read('/proc/device-tree/model')?.replaceAll('\0', '').trim().slice(0, 100);
  return {
    ...current,
    softwareVersion,
    ...(model && { deviceModel: model }),
    uptimeSeconds: Math.floor(os.uptime()),
    diskFreeBytes: bavail * bsize,
    diskTotalBytes: blocks * bsize,
    temperatureC: temperature(),
    network: network(),
  };
}
