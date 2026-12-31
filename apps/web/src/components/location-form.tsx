'use client';

import { type Location, locationTypeSchema } from '@dsignos/contracts';
import { countryName, countryOptions, LOCATION_TYPE_LABELS } from '../lib/labels';
import { ApiForm, field } from './api-form';
import { TimezoneSelect } from './timezone-select';

interface Props {
  /** The location to change, or nothing for a new one. */
  location?: Location;
  defaultTimezone: string;
  onSave: (body: object) => Promise<void>;
}

export function LocationForm({ location, defaultTimezone, onSave }: Props) {
  const address = location?.address ?? { country: 'BE' };
  return (
    <ApiForm
      done={location ? 'Locatie opgeslagen' : 'Locatie toegevoegd'}
      about={(data) => field(data, 'name')}
      submitLabel={location ? 'Wijzigingen opslaan' : 'Locatie toevoegen'}
      onSubmit={(data) => {
        const parts = ['street', 'postalCode', 'city', 'country'].map((name) => [
          name,
          field(data, name).trim(),
        ]);
        return onSave({
          name: field(data, 'name'),
          locationType: field(data, 'locationType'),
          timezone: field(data, 'timezone'),
          address: Object.fromEntries(parts.filter(([, value]) => value !== '')) as object,
        });
      }}
    >
      <label>
        Naam
        <input name="name" defaultValue={location?.name} maxLength={120} required />
      </label>
      <label>
        Soort
        <select name="locationType" defaultValue={location?.locationType ?? 'permanent'}>
          {locationTypeSchema.options.map((type) => (
            <option key={type} value={type}>
              {LOCATION_TYPE_LABELS[type]}
            </option>
          ))}
        </select>
      </label>
      <label>
        Straat en nummer
        <input name="street" defaultValue={address.street} maxLength={200} />
      </label>
      <div className="columns">
        <label>
          Postcode
          <input name="postalCode" defaultValue={address.postalCode} maxLength={20} />
        </label>
        <label>
          Plaats
          <input name="city" defaultValue={address.city} maxLength={100} />
        </label>
      </div>
      <label>
        Land
        <select name="country" defaultValue={address.country ?? ''}>
          <option value="">Niet ingevuld</option>
          {countryOptions(address.country).map((code) => (
            <option key={code} value={code}>
              {countryName(code)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Tijdzone
        <TimezoneSelect name="timezone" value={location?.timezone ?? defaultTimezone} />
      </label>
    </ApiForm>
  );
}
