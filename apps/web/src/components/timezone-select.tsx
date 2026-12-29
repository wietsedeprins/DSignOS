import { timezoneOptions } from '../lib/labels';

interface Props {
  name: string;
  value: string;
  onChange?: (value: string) => void;
}

export function TimezoneSelect({ name, value, onChange }: Props) {
  return (
    <select name={name} defaultValue={value} onChange={({ target }) => onChange?.(target.value)}>
      {timezoneOptions(value).map((zone) => (
        <option key={zone}>{zone}</option>
      ))}
    </select>
  );
}
