import type { Target } from '@dsignos/contracts';
import { byName, WEEKDAYS } from '../lib/labels';

interface Named {
  id: string;
  name: string;
}

interface TargetsProps {
  players: Named[];
  groups: Named[];
  value: Target[];
  onChange: (targets: Target[]) => void;
}

/** On which screens something plays. */
export function Targets({ players, groups, ...rest }: TargetsProps) {
  if (players.length + groups.length === 0) return <p>Voeg eerst een player toe.</p>;
  return (
    <>
      <Checks type="screen_group" title="Schermgroepen" items={groups} {...rest} />
      <Checks type="player" title="Schermen" items={players} {...rest} />
    </>
  );
}

interface ChecksProps extends Pick<TargetsProps, 'value' | 'onChange'> {
  type: Target['type'];
  title: string;
  items: Named[];
}

function Checks({ type, title, items, value, onChange }: ChecksProps) {
  if (items.length === 0) return null;
  return (
    <div className="checks" role="group" aria-label={title}>
      <strong>{title}</strong>
      {byName(items, ({ name }) => name).map(({ id, name }) => (
        <label key={id} className="check">
          <input
            type="checkbox"
            checked={value.some((target) => target.id === id)}
            onChange={({ target }) =>
              onChange(
                target.checked ? [...value, { type, id }] : value.filter((it) => it.id !== id),
              )
            }
          />
          {name}
        </label>
      ))}
    </div>
  );
}

interface WeekdaysProps {
  value: number[];
  onChange: (weekdays: number[]) => void;
}

export function Weekdays({ value, onChange }: WeekdaysProps) {
  return (
    <div className="checks" role="group" aria-label="Dagen">
      {WEEKDAYS.map((label, index) => (
        <label key={label} className="check">
          <input
            type="checkbox"
            checked={value.includes(index + 1)}
            onChange={({ target }) =>
              onChange(
                target.checked
                  ? [...value, index + 1].sort()
                  : value.filter((day) => day !== index + 1),
              )
            }
          />
          {label}
        </label>
      ))}
    </div>
  );
}
