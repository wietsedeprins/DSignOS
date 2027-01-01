interface Props {
  title: string;
  /** `label` stands below the bar. Empty when there is no room for all of them. */
  bars: { name: string; label: string; value: number }[];
}

const count = (value: number) => value.toLocaleString('nl-BE');

/** Compares a few numbers of one kind. With many bars, only the highest has its number above it. */
export function BarChart({ title, bars }: Props) {
  const highest = Math.max(1, ...bars.map(({ value }) => value));
  const all = bars.map(({ name, value }) => `${name}: ${count(value)}`);
  return (
    <figure className="bars">
      <figcaption>{title}</figcaption>
      <div role="img" aria-label={`${title}. ${all.join(', ')}`}>
        {bars.map(({ name, label, value }, index) => (
          <div key={name} title={all[index]}>
            <span>{(bars.length <= 7 || value === highest) && count(value)}</span>
            <i style={{ height: `${(value / highest) * 100}%` }} />
            <small>{label}</small>
          </div>
        ))}
      </div>
    </figure>
  );
}
