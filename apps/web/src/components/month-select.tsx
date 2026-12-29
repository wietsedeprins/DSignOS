import { monthLabel, monthPlus } from '../lib/labels';

interface Props {
  name?: string;
  value?: string;
  onChange?: (month: string) => void;
  /** The current month in Belgium, which the API knows. */
  current: string;
  /** How many months before and after the current one can be chosen. */
  from: number;
  to: number;
}

/** A list, because not every browser has a field for a month. */
export function MonthSelect({ name, value, onChange, current, from, to }: Props) {
  const months = Array.from({ length: to - from + 1 }, (_, index) =>
    monthPlus(current, from + index),
  );
  return (
    <select
      name={name}
      {...(onChange
        ? { value, onChange: (event) => onChange(event.target.value) }
        : { defaultValue: value ?? current })}
    >
      {months.map((month) => (
        <option key={month} value={month}>
          {monthLabel(month)}
        </option>
      ))}
    </select>
  );
}
