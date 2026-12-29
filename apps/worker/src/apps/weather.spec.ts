import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { MetNorway, summarize, withEarlierToday } from './weather.js';

const GENT = { name: 'Gent', latitude: 51.05434, longitude: 3.71742 };
const entry = (time: string, temperature: number, symbol: string, period = 'next_1_hours') => ({
  time,
  data: {
    instant: { details: { air_temperature: temperature } },
    [period]: { summary: { symbol_code: symbol } },
  },
});
const SERIES = [
  entry('2026-07-01T10:00:00Z', 24.4, 'clearsky_day'),
  entry('2026-07-01T21:30:00Z', 15, 'partlycloudy_night'),
  entry('2026-07-01T22:00:00Z', 14, 'lightrainshowersandthunder_night'),
  entry('2026-07-02T06:00:00Z', 12, 'fog', 'next_6_hours'),
  entry('2026-07-02T12:00:00Z', 19, 'heavyrain', 'next_6_hours'),
  entry('2026-07-03T00:00:00Z', 11, 'cloudy', 'next_6_hours'),
];

describe('summarize', () => {
  it('gives hours, and days in the timezone of the customer', () => {
    const { hours, days } = summarize(SERIES, 'Europe/Brussels');
    expect(hours.map(({ icon }) => icon)).toEqual(['clear', 'partly_night', 'thunder']);
    expect(days).toEqual([
      { date: '2026-07-01', min: 15, max: 24.4, icon: 'clear' },
      { date: '2026-07-02', min: 12, max: 19, icon: 'heavy_rain' },
      // Of the third day only the night is known.
    ]);
  });

  it('remembers how warm it was earlier today', () => {
    const data = (series: typeof SERIES) => ({
      ...{ type: 'weather' as const, place: 'Gent', attribution: '' },
      ...summarize(series, 'Europe/Brussels'),
    });
    const evening = withEarlierToday(data(SERIES.slice(1)), data(SERIES));
    expect(evening.days[0]).toMatchObject({ date: '2026-07-01', min: 15, max: 24.4 });
    expect(evening.days[1]).toMatchObject({ date: '2026-07-02', max: 19 });
  });
});

describe('MetNorway', () => {
  let stop: (() => void) | undefined;
  afterEach(() => stop?.());
  async function serve(listener: RequestListener): Promise<MetNorway> {
    const server = createServer(listener);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    stop = () => server.close();
    const { port } = server.address() as AddressInfo;
    return new MetNorway('https://signage.example', `http://127.0.0.1:${port}/`);
  }

  it('says who asks, and asks once for everybody in the same place', async () => {
    const asked: (string | undefined)[][] = [];
    const expires = new Date(Date.now() + 3600_000);
    const provider = await serve((request, response) => {
      asked.push([request.url, request.headers['user-agent']]);
      response.setHeader('Expires', expires.toUTCString());
      response.end(JSON.stringify({ properties: { timeseries: SERIES } }));
    });
    const first = await provider.forecast(GENT, 'Europe/Brussels');
    const second = await provider.forecast({ ...GENT, name: 'Toog' }, 'Asia/Tokyo');
    expect(asked).toEqual([['/?lat=51.05&lon=3.72', 'DSignOS https://signage.example']]);
    expect(first.data).toMatchObject({ place: 'Gent', attribution: 'MET Norway' });
    expect(second.data.place).toBe('Toog');
    expect(Math.abs(first.expires.getTime() - expires.getTime())).toBeLessThan(1_000);
  });

  it.each([
    [403, '', 'refused'],
    [500, '', 'unreachable'],
    [200, '<html>', 'unreachable'],
  ])('explains an answer with status %i', async (status, body, problem) => {
    const provider = await serve((_request, response) => {
      response.writeHead(status);
      response.end(body);
    });
    await expect(provider.forecast(GENT, 'UTC')).rejects.toMatchObject({ problem });
  });
});
