import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { findPlaces, parsePlaces } from './places';

const places = parsePlaces(
  readFileSync(new URL('../../public/places.txt', import.meta.url), 'utf8'),
);
const first = (typed: string) => findPlaces(places, typed)[0];

describe('findPlaces', () => {
  it('finds a place under each of its names, and in Belgium first', () => {
    expect(first('gent')).toMatchObject({ name: 'Gent', country: 'BE', latitude: 51.05 });
    expect(first('Brussel')).toMatchObject({ name: 'Brussel', country: 'BE' });
    expect(first('bruxelles')).toMatchObject({ name: 'Bruxelles', latitude: 50.85 });
    expect(first('liege')).toMatchObject({ name: 'Liège' });
    expect(first('Luik')).toMatchObject({ name: 'Luik', country: 'BE' });
    expect(first('den haag')).toMatchObject({ name: 'Den Haag', country: 'NL' });
    expect(first('Aalst')).toMatchObject({ country: 'BE' });
  });

  it('gives a short list, and nothing for too little', () => {
    expect(findPlaces(places, 'sint')).toHaveLength(8);
    expect(findPlaces(places, 'a')).toEqual([]);
    expect(findPlaces(places, 'xyzzy')).toEqual([]);
  });

  it('knows where every place is', () => {
    expect(places.length).toBeGreaterThan(20_000);
    expect(places.filter(({ latitude, longitude }) => !(latitude > 40 && longitude < 16))).toEqual(
      [],
    );
  });
});
