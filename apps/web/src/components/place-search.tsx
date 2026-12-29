'use client';

import { useCallback, useState } from 'react';
import { countryName } from '../lib/labels';
import { findPlaces, parsePlaces, type Place } from '../lib/places';
import { Loaded, useResource } from './resource';

async function loadPlaces(): Promise<Place[]> {
  const response = await fetch('/places.txt');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return parsePlaces(await response.text());
}

/** Looks up a city in a list of our own, so that no other company sees what somebody types. */
export function PlaceSearch({ onPick }: { onPick: (place: Place) => void }) {
  const [typed, setTyped] = useState('');
  const places = useResource(useCallback(() => loadPlaces(), []));
  return (
    <Loaded resource={places}>
      {(all) => {
        const found = findPlaces(all, typed);
        return (
          <div>
            <label>
              Plaats zoeken
              <input
                type="search"
                value={typed}
                placeholder="Bijvoorbeeld Gent"
                onChange={({ target }) => setTyped(target.value)}
                onKeyDown={(event) => {
                  // Enter would save the form.
                  if (event.key === 'Enter') event.preventDefault();
                }}
              />
            </label>
            {typed.trim().length > 1 && found.length === 0 && (
              <p>Geen plaats gevonden. Kies een grotere plaats in de buurt.</p>
            )}
            <ul className="found" aria-label="Gevonden plaatsen">
              {found.map((place) => (
                <li key={`${place.name} ${place.latitude} ${place.longitude}`}>
                  <button
                    type="button"
                    className="pick"
                    onClick={() => {
                      onPick(place);
                      setTyped('');
                    }}
                  >
                    <strong>{place.name}</strong>
                    <small>
                      {[place.region, countryName(place.country)].filter(Boolean).join(', ')}
                    </small>
                  </button>
                </li>
              ))}
            </ul>
            <small>
              België, Nederland, Luxemburg, Frankrijk en Duitsland. Plaatsen: GeoNames, CC BY 4.0.
            </small>
          </div>
        );
      }}
    </Loaded>
  );
}
