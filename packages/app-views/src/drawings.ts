import type { WeatherIcon } from '@dsignos/contracts';
import { encode } from 'uqr';
import type { Drawing, Shape } from './node.js';

const SUN = '#f5b301';
const MOON = '#d9dde6';
const CLOUD = '#b9c2cf';
const DARK_CLOUD = '#8592a5';
const WATER = '#4a9be8';
const ICE = '#a9d6f5';
const BOLT = '#f5b301';

const round = (value: number) => Math.round(value * 100) / 100;
const circle = (x: number, y: number, r: number) =>
  `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;

function sun(x: number, y: number, r: number): Shape[] {
  const rays = Array.from({ length: 8 }, (_, i) => {
    const [dx, dy] = [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)];
    const at = (d: number) => `${round(x + dx * d)} ${round(y + dy * d)}`;
    return `M${at(r * 1.4)}L${at(r * 1.85)}`;
  });
  return [
    { path: circle(x, y, r), color: SUN },
    { path: rays.join(''), color: SUN, line: round(r * 0.22) },
  ];
}

/** The part of a disc that another one does not cover. */
const moon = (x: number, y: number, r: number): Shape => ({
  path: `M${round(x + r * 0.3)} ${round(y - r)}a${r} ${r} 0 1 0 ${round(r * 0.75)} ${round(r * 1.35)}a${round(r * 0.8)} ${round(r * 0.8)} 0 0 1 ${round(-r * 0.75)} ${round(-r * 1.35)}z`,
  color: MOON,
});

/** 72 wide and 41 high, from its left and lowest point. */
const cloud = (x: number, y: number, color = CLOUD): Shape => ({
  path: `M${x + 16} ${y}a16 16 0 0 1 -1 -31.9a21 21 0 0 1 39.5 -3.2a17.5 17.5 0 0 1 1.5 35.1z`,
  color,
});

const strokes = (path: string, color: string): Shape => ({ path, color, line: 5 });
const flakes = (points: [number, number][]): Shape => ({
  path: points.map(([x, y]) => circle(x, y, 4)).join(''),
  color: ICE,
});

const WEATHER: Readonly<Record<WeatherIcon, Shape[]>> = {
  clear: sun(50, 50, 22),
  clear_night: [moon(50, 50, 30)],
  partly: [...sun(64, 34, 15), cloud(12, 80)],
  partly_night: [moon(66, 34, 20), cloud(12, 80)],
  cloudy: [cloud(26, 60, DARK_CLOUD), cloud(8, 78)],
  fog: [cloud(14, 58), strokes('M18 70H82M26 82H74', CLOUD)],
  rain: [cloud(14, 60), strokes('M34 70L29 84M52 70L47 84M70 70L65 84', WATER)],
  heavy_rain: [
    cloud(14, 56, DARK_CLOUD),
    strokes('M30 66L22 90M44 66L36 90M58 66L50 90M72 66L64 90', WATER),
  ],
  sleet: [cloud(14, 60), strokes('M34 70L29 84M70 70L65 84', WATER), flakes([[50, 78]])],
  snow: [
    cloud(14, 60),
    flakes([
      [32, 74],
      [50, 82],
      [68, 74],
    ]),
  ],
  thunder: [
    cloud(14, 58, DARK_CLOUD),
    { path: 'M54 52L36 76H48L42 96L66 68H53L60 52z', color: BOLT },
  ],
};

export const weatherIcon = (icon: WeatherIcon): Drawing => ({
  ...{ class: 'icon', size: 100, shapes: WEATHER[icon] },
});

/** Always dark on light with a white edge, because many phones cannot read it the other way. */
export function qrCode(text: string): Drawing {
  const { data, size } = encode(text, { border: 3 });
  const rows = data.flatMap((row, y) => {
    // One long shape per run, so that no thin lines appear between the squares.
    const runs: string[] = [];
    for (let x = 0; x < size; x++) {
      if (!row[x]) continue;
      const start = x;
      while (row[x + 1]) x++;
      runs.push(`M${start} ${y}h${x - start + 1}v1h${start - x - 1}z`);
    }
    return runs;
  });
  return {
    ...{ class: 'code', size },
    shapes: [
      { path: `M0 0h${size}v${size}h${-size}z`, color: '#ffffff' },
      { path: rows.join(''), color: '#000000' },
    ],
  };
}

export function clockFace(hours: number, minutes: number, seconds: number | null): Drawing {
  const at = (turn: number, distance: number) => {
    const angle = turn * 2 * Math.PI;
    return `${round(50 + Math.sin(angle) * distance)} ${round(50 - Math.cos(angle) * distance)}`;
  };
  const ticks = (count: number, from: number) =>
    Array.from({ length: count }, (_, i) => `M${at(i / count, from)}L${at(i / count, 46)}`).join(
      '',
    );
  const hand = (turn: number, back: number, length: number) =>
    `M${at(turn + 0.5, back)}L${at(turn, length)}`;
  const minute = minutes + (seconds ?? 0) / 60;
  return {
    ...{ class: 'face', size: 100 },
    shapes: [
      { path: ticks(60, 44), color: 'text', line: 0.6 },
      { path: ticks(12, 40), color: 'text', line: 2 },
      { path: hand((hours + minute / 60) / 12, 6, 25), color: 'text', line: 4.5 },
      { path: hand(minute / 60, 6, 37), color: 'text', line: 3 },
      ...(seconds === null
        ? []
        : [{ path: hand(seconds / 60, 9, 40), color: 'accent', line: 1.2 }]),
      { path: circle(50, 50, 2.6), color: seconds === null ? 'text' : 'accent' },
    ],
  };
}
