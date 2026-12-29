import type { WeatherSource } from '@dsignos/contracts';

export interface Place extends WeatherSource {
  /** What it is also called, for example in the other language of the country. */
  others: string;
  region: string;
  country: string;
}

/** The nearest first, because that is where most screens are. */
const COUNTRIES = ['BE', 'NL', 'LU', 'FR', 'DE'];

const simple = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Reads places.txt, which scripts/build-places.mjs makes. */
export function parsePlaces(text: string): Place[] {
  return text
    .trim()
    .split('\n')
    .map((line) => {
      const [name = '', others = '', region = '', country = '', latitude, longitude] =
        line.split('\t');
      return {
        ...{ name, others, region, country },
        ...{ latitude: Number(latitude), longitude: Number(longitude) },
      };
    });
}

/** The best matches for what somebody typed, whatever the accents and capitals. */
export function findPlaces(places: Place[], typed: string, limit = 8): Place[] {
  const wanted = simple(typed);
  if (wanted.length < 2) return [];
  const found = places.flatMap((place) => {
    // Shown under the name that was typed, also when that is not the first one.
    const ranks = [place.name, ...place.others.split(', ')].filter(Boolean).map((name) => {
      const text = simple(name);
      const rank =
        text === wanted
          ? 0
          : text.startsWith(wanted)
            ? 1
            : ` ${text}`.includes(` ${wanted}`)
              ? 2
              : 3;
      return { name, rank };
    });
    const best = ranks.reduce((a, b) => (b.rank < a.rank ? b : a), { name: '', rank: 3 });
    return best.rank === 3 ? [] : [{ place: { ...place, name: best.name }, rank: best.rank }];
  });
  return found
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        COUNTRIES.indexOf(a.place.country) - COUNTRIES.indexOf(b.place.country) ||
        a.place.name.localeCompare(b.place.name, 'nl'),
    )
    .slice(0, limit)
    .map(({ place }) => place);
}
