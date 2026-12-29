'use client';

import { type Measurements, measurementsSchema } from '@dsignos/contracts';
import { useCallback, useState } from 'react';
import { callApi } from '../lib/api';
import { dateTime, degrees, gigabytes, percent } from '../lib/labels';
import { LineChart } from './line-chart';
import { Loaded, useResource } from './resource';
import { useTenant } from './tenant';

const MINUTE = 60_000;
const PERIODS = [
  ['24', '24 uur'],
  ['168', '7 dagen'],
  ['720', '30 dagen'],
] as const;

/** Temperature, wifi and storage over time. */
export function PlayerHistory({ path }: { path: string }) {
  const { tenant, support } = useTenant();
  const [hours, setHours] = useState('24');
  const history = useResource(
    useCallback(
      async () =>
        measurementsSchema.parse(
          await callApi(`${path}/measurements?hours=${hours}`, 'GET', undefined, tenant.id),
        ),
      [path, hours, tenant.id],
    ),
    support ? {} : { pollMs: 5 * MINUTE },
  );
  return (
    <section>
      <h2>Metingen</h2>
      <fieldset className="periods">
        <legend>Periode</legend>
        {PERIODS.map(([value, label]) => (
          <label key={value} className="check">
            <input
              type="radio"
              name="period"
              value={value}
              checked={hours === value}
              onChange={() => setHours(value)}
            />
            {label}
          </label>
        ))}
      </fieldset>
      <Loaded resource={history}>{(data) => <Charts {...data} />}</Loaded>
    </section>
  );
}

function Charts({ from, to, stepMinutes, points }: Measurements) {
  if (points.length === 0) return <p>In deze periode zijn er geen metingen.</p>;
  const time = {
    ...{ from: Date.parse(from), to: Date.parse(to), stepMs: stepMinutes * MINUTE },
  };
  const series = (value: (point: Measurements['points'][number]) => number | null) =>
    points.map((point) => ({ at: Date.parse(point.at), value: value(point) }));
  return (
    <>
      <LineChart
        {...time}
        title="Temperatuur in °C"
        points={series(({ temperatureC }) => temperatureC)}
        format={degrees}
      />
      <LineChart
        {...time}
        title="Wifisignaal in %"
        scale={[0, 50, 100]}
        points={series(({ signalPercent }) => signalPercent)}
        format={percent}
      />
      <LineChart
        {...time}
        title="Vrije opslag in GB"
        points={series(({ diskFreeBytes }) => diskFreeBytes / 1e9)}
        format={(value) => gigabytes(value * 1e9)}
      />
      <small>Waar de lijn onderbroken is, liet de player niets van zich horen.</small>
      <details>
        <summary>Als tabel</summary>
        <div className="scroll tall">
          <table aria-label="Metingen">
            <thead>
              <tr>
                <th scope="col">Tijd</th>
                <th scope="col">Temperatuur</th>
                <th scope="col">Wifi</th>
                <th scope="col">Vrij</th>
              </tr>
            </thead>
            <tbody>
              {points.toReversed().map(({ at, temperatureC, signalPercent, diskFreeBytes }) => (
                <tr key={at}>
                  <td>{dateTime(at)}</td>
                  <td>{temperatureC === null ? '' : degrees(temperatureC)}</td>
                  <td>{signalPercent === null ? '' : percent(signalPercent)}</td>
                  <td>{gigabytes(diskFreeBytes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
