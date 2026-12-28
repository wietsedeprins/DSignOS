import { timezoneOptions } from '../lib/labels';

export function TimezoneSelect({ name, value }: { name: string; value: string }) {
  return (
    <select name={name} defaultValue={value}>
      {timezoneOptions(value).map((zone) => (
        <option key={zone}>{zone}</option>
      ))}
    </select>
  );
}
