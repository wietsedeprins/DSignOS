import type { WeatherData, WeatherIcon, WeatherSource } from '@dsignos/contracts';
import { toLocal } from '@dsignos/scheduling';
import { z } from 'zod';
import { FeedError } from './feed-error.js';

export interface Forecast {
  data: WeatherData;
  /** Before this moment the source has nothing newer. */
  expires: Date;
}

/** A source of weather. Another one only has to give the same data. */
export interface WeatherProvider {
  forecast(place: WeatherSource, timezone: string): Promise<Forecast>;
}
export const WEATHER_PROVIDER = Symbol('WEATHER_PROVIDER');

export class NoWeather implements WeatherProvider {
  forecast(): Promise<Forecast> {
    return Promise.reject(new FeedError('not_configured'));
  }
}

const ADDRESS = 'https://api.met.no/weatherapi/locationforecast/2.0/compact';
const TIMEOUT = 15_000;
const HALF_HOUR = 30 * 60_000;
const MAX_REMEMBERED = 500;

const periodSchema = z.object({ summary: z.object({ symbol_code: z.string() }) });
const answerSchema = z.object({
  properties: z.object({
    timeseries: z.array(
      z.object({
        time: z.iso.datetime(),
        data: z.object({
          instant: z.object({ details: z.object({ air_temperature: z.number() }) }),
          next_1_hours: periodSchema.optional(),
          next_6_hours: periodSchema.optional(),
        }),
      }),
    ),
  }),
});
type Series = z.infer<typeof answerSchema>['properties']['timeseries'];

interface Remembered {
  series: Series;
  expires: number;
  lastModified: string | null;
}

/**
 * The Norwegian Meteorological Institute, which covers the whole world. Its terms ask for a way to
 * reach whoever uses it, for places that are not too precise, and not to ask again before `Expires`.
 */
export class MetNorway implements WeatherProvider {
  /** By place, because many customers are in the same city. */
  private readonly remembered = new Map<string, Remembered>();

  constructor(
    private readonly contact: string,
    private readonly address = ADDRESS,
  ) {}

  async forecast(place: WeatherSource, timezone: string): Promise<Forecast> {
    const { series, expires } = await this.seriesAt(place);
    return {
      data: {
        ...{ type: 'weather', place: place.name, attribution: 'MET Norway' },
        ...summarize(series, timezone),
      },
      expires: new Date(expires),
    };
  }

  private async seriesAt({ latitude, longitude }: WeatherSource): Promise<Remembered> {
    const query = `?lat=${latitude.toFixed(2)}&lon=${longitude.toFixed(2)}`;
    const known = this.remembered.get(query);
    if (known && known.expires > Date.now()) return known;
    let response: Response;
    try {
      response = await fetch(this.address + query, {
        headers: {
          'User-Agent': `DSignOS ${this.contact}`,
          ...(known?.lastModified && { 'If-Modified-Since': known.lastModified }),
        },
        signal: AbortSignal.timeout(TIMEOUT),
      });
    } catch {
      throw new FeedError('unreachable');
    }
    const expires = Math.max(
      Date.parse(response.headers.get('expires') ?? '') || 0,
      Date.now() + HALF_HOUR,
    );
    if (response.status === 304 && known) {
      known.expires = expires;
      return known;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new FeedError([401, 403].includes(response.status) ? 'refused' : 'unreachable');
    }
    const answer = answerSchema.safeParse(await response.json().catch(() => null));
    if (!answer.success) throw new FeedError('unreachable');
    const { timeseries: series } = answer.data.properties;
    const found = { series, expires, lastModified: response.headers.get('last-modified') };
    if (this.remembered.size >= MAX_REMEMBERED) this.remembered.clear();
    this.remembered.set(query, found);
    return found;
  }
}

/** Two days by the hour, and every day that the forecast covers around noon. */
export function summarize(series: Series, timezone: string): Pick<WeatherData, 'hours' | 'days'> {
  const entries = series.flatMap(({ time, data }) => {
    const code = (data.next_1_hours ?? data.next_6_hours)?.summary.symbol_code;
    if (!code) return [];
    const [date = '', clock = ''] = toLocal(new Date(time), timezone).split('T');
    return [
      {
        ...{ at: new Date(time).toISOString(), date, icon: iconOf(code) },
        temperature: data.instant.details.air_temperature,
        fromNoon: Math.abs(Number(clock.slice(0, 2)) - 12),
        isHourly: data.next_1_hours !== undefined,
      },
    ];
  });
  const hours = entries
    .filter(({ isHourly }) => isHourly)
    .map(({ at, temperature, icon }) => ({ at, temperature, icon }));
  const dates = [...new Set(entries.map(({ date }) => date))];
  const days = dates.flatMap((date, index) => {
    const ofDay = entries.filter((entry) => entry.date === date);
    const middle = ofDay.reduce((best, entry) => (entry.fromNoon < best.fromNoon ? entry : best));
    // The last day can end in the morning. Today can begin late, because its morning is over.
    if (index > 0 && middle.fromNoon > 3) return [];
    const temperatures = ofDay.map(({ temperature }) => temperature);
    return [
      {
        ...{ date, icon: byDay(middle.icon) },
        ...{ min: Math.min(...temperatures), max: Math.max(...temperatures) },
      },
    ];
  });
  return { hours, days };
}

/**
 * The forecast only has what is still to come. In the evening the warmest moment of today is over,
 * so that comes from what was fetched before.
 */
export function withEarlierToday(next: WeatherData, previous: WeatherData): WeatherData {
  const [today, ...later] = next.days;
  const earlier = previous.days.find(({ date }) => date === today?.date);
  if (!today || !earlier) return next;
  const min = Math.min(today.min, earlier.min);
  const max = Math.max(today.max, earlier.max);
  return { ...next, days: [{ ...today, min, max }, ...later] };
}

const byDay = (icon: WeatherIcon): WeatherIcon =>
  icon === 'clear_night' ? 'clear' : icon === 'partly_night' ? 'partly' : icon;

/** Their codes look like `lightrainshowersandthunder_night`. */
function iconOf(code: string): WeatherIcon {
  const isNight = code.endsWith('_night');
  if (code.includes('thunder')) return 'thunder';
  if (code.includes('sleet')) return 'sleet';
  if (code.includes('snow')) return 'snow';
  if (code.startsWith('heavyrain')) return 'heavy_rain';
  if (code.includes('rain')) return 'rain';
  if (code.startsWith('fog')) return 'fog';
  if (code.startsWith('clearsky')) return isNight ? 'clear_night' : 'clear';
  if (code.startsWith('fair') || code.startsWith('partlycloudy')) {
    return isNight ? 'partly_night' : 'partly';
  }
  return 'cloudy';
}
