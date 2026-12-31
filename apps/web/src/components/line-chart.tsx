'use client';

import { type KeyboardEvent, type PointerEvent, useState } from 'react';
import { type ChartPoint, nearest, segments, timeTicks, valueTicks } from '../lib/chart';
import { dateTime } from '../lib/labels';

const WIDTH = 480;
const HEIGHT = 150;
const PLOT = { left: 44, right: 472, top: 10, bottom: 124 };

interface Props {
  title: string;
  points: ChartPoint[];
  from: number;
  to: number;
  stepMs: number;
  /** Round numbers for the grid, when the ends of the scale are known. */
  scale?: number[];
  /** With its unit. */
  format: (value: number) => string;
  /** How to write the moment of a point. */
  moment?: (at: number) => string;
}

const dateAndTime = (at: number) => dateTime(new Date(at).toISOString());

/** One measurement over time. Point at it, or use the arrow keys, to read a value. */
export function LineChart({
  title,
  points,
  from,
  to,
  stepMs,
  scale,
  format,
  moment = dateAndTime,
}: Props) {
  const [chosen, setChosen] = useState<number>();
  const runs = segments(points, stepMs);
  const known = runs.flat();
  const last = known.at(-1);
  if (!last) return null;

  const ticks = scale ?? valueTicks(known.map(({ value }) => value));
  const [low = 0, high = 1] = [ticks[0], ticks.at(-1)];
  const x = (at: number) => PLOT.left + ((at - from) / (to - from)) * (PLOT.right - PLOT.left);
  const y = (value: number) =>
    PLOT.bottom - ((value - low) / (high - low)) * (PLOT.bottom - PLOT.top);
  const active = chosen === undefined ? undefined : nearest(known, chosen);

  function point(event: PointerEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const position = ((event.clientX - box.left) / box.width) * WIDTH;
    setChosen(from + ((position - PLOT.left) / (PLOT.right - PLOT.left)) * (to - from));
  }

  function step(event: KeyboardEvent) {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (event.key === 'Escape') setChosen(undefined);
    if (move === undefined) return;
    event.preventDefault();
    const index = active ? known.indexOf(active) + move : known.length - 1;
    setChosen((known[Math.min(Math.max(index, 0), known.length - 1)] ?? last)?.at);
  }

  return (
    <figure className="chart">
      <figcaption>
        {title} <strong>{format(last.value)}</strong>
      </figcaption>
      <div>
        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          role="img"
          aria-label={`${title}: laagste ${format(Math.min(...known.map(({ value }) => value)))}, hoogste ${format(Math.max(...known.map(({ value }) => value)))}, laatste ${format(last.value)}`}
          tabIndex={0}
          onPointerMove={point}
          onPointerDown={point}
          onPointerLeave={() => setChosen(undefined)}
          onBlur={() => setChosen(undefined)}
          onKeyDown={step}
        >
          {ticks.map((tick) => (
            <g key={tick}>
              <line className="grid" x1={PLOT.left} x2={PLOT.right} y1={y(tick)} y2={y(tick)} />
              <text x={PLOT.left - 6} y={y(tick)} textAnchor="end" dominantBaseline="middle">
                {tick.toLocaleString('nl-BE')}
              </text>
            </g>
          ))}
          {timeTicks(from, to).map(({ at, label }) => (
            <text key={at} x={x(at)} y={HEIGHT - 6} textAnchor="middle">
              {label}
            </text>
          ))}
          {runs.map((run) => {
            const [first] = run;
            if (!first) return null;
            // A single measurement between two gaps has no line, but must still be seen.
            return run.length === 1 ? (
              <circle key={first.at} cx={x(first.at)} cy={y(first.value)} r={2} />
            ) : (
              <polyline
                key={first.at}
                points={run.map(({ at, value }) => `${x(at)},${y(value)}`).join(' ')}
              />
            );
          })}
          {active && (
            <>
              <line
                className="cursor"
                x1={x(active.at)}
                x2={x(active.at)}
                y1={PLOT.top}
                y2={PLOT.bottom}
              />
              <circle className="marker" cx={x(active.at)} cy={y(active.value)} r={5} />
            </>
          )}
        </svg>
        {active && (
          <p
            role="status"
            className="tooltip"
            style={
              x(active.at) < WIDTH / 2
                ? { left: `${(x(active.at) / WIDTH) * 100 + 2}%` }
                : { right: `${100 - (x(active.at) / WIDTH) * 100 + 2}%` }
            }
          >
            <strong>{format(active.value)}</strong> {moment(active.at)}
          </p>
        )}
      </div>
    </figure>
  );
}
