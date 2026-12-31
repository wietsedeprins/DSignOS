'use client';

import { OTHER_SOURCES, type WebsiteStats, websiteStatsSchema } from '@dsignos/contracts';
import { useCallback, useState } from 'react';
import { LineChart } from '../../components/line-chart';
import { Loaded, useResource } from '../../components/resource';
import { callApi } from '../../lib/api';
import { valueTicks } from '../../lib/chart';

const PERIODS = [
  [7, '7 dagen'],
  [30, '30 dagen'],
  [90, '90 dagen'],
  [365, '1 jaar'],
] as const;
const DAY = 86_400_000;

const count = (value: number) => value.toLocaleString('nl-BE');
const dayText = (at: number) =>
  new Date(at).toLocaleDateString('nl-BE', { weekday: 'short', day: 'numeric', month: 'long' });

export default function WebsitePage() {
  const [days, setDays] = useState<number>(30);
  const stats = useResource(
    useCallback(
      async () => websiteStatsSchema.parse(await callApi(`/platform/website/stats?days=${days}`)),
      [days],
    ),
  );
  return (
    <>
      <h1>Bezoek op je website</h1>
      <p>Alleen platformbeheerders zien deze cijfers. Klanten en bezoekers niet.</p>
      <fieldset className="periods">
        <legend>Periode</legend>
        {PERIODS.map(([value, label]) => (
          <label key={value} className="check">
            <input
              type="radio"
              name="period"
              value={value}
              checked={days === value}
              onChange={() => setDays(value)}
            />
            {label}
          </label>
        ))}
      </fieldset>
      <Loaded resource={stats}>{(data) => <Stats stats={data} />}</Loaded>
    </>
  );
}

function Stats({ stats: { totals, previous, days, sources, pages, devices } }: Props) {
  if (totals.views + totals.demos + previous.views === 0) {
    return (
      <p>Nog geen bezoeken. Het tellen begint vanzelf zodra je website op je server draait.</p>
    );
  }
  const points = days.map(({ date, visits }) => ({
    at: new Date(`${date}T00:00`).getTime(),
    value: visits,
  }));
  return (
    <>
      <dl className="figures">
        <Figure name="bezoeken" now={totals.visits} before={previous.visits} />
        <Figure name="bekeken pagina’s" now={totals.views} before={previous.views} />
        <Figure name="kliks voor een demo" now={totals.demos} before={previous.demos} />
      </dl>
      <LineChart
        title="Bezoeken per dag, vandaag tot nu toe"
        points={points}
        from={points[0]?.at ?? 0}
        to={points.at(-1)?.at ?? 0}
        stepMs={DAY}
        // From nothing, so that a high line is a busy day.
        scale={valueTicks([0, ...days.map(({ visits }) => visits)])}
        format={count}
        moment={dayText}
      />
      <Parts
        title="Waar bezoekers vandaan komen"
        head="Website"
        parts={sources}
        label={(value) => SOURCES[value] ?? value}
      />
      <Parts
        title="Pagina’s"
        head="Pagina"
        parts={pages}
        label={(value) => PAGES[value] ?? value}
      />
      <Parts
        title="Toestellen"
        head="Toestel"
        parts={devices}
        label={(value) => DEVICES[value] ?? value}
      />
      <h2>Zo wordt er geteld</h2>
      <p>
        De website plaatst geen cookies en herkent niemand. Wie twee keer langskomt, telt dus als
        twee bezoeken, en ook je eigen bezoeken tellen mee. Een klik voor een demo is een klik op je
        e-mailadres of telefoonnummer. Of er daarna echt een mail of een telefoontje kwam, is niet
        bekend.
      </p>
    </>
  );
}

interface Props {
  stats: WebsiteStats;
}

const SOURCES: Record<string, string> = {
  '': 'Rechtstreeks (adres getypt, QR-code, mail of onbekend)',
  [OTHER_SOURCES]: 'Andere websites',
};
const PAGES: Record<string, string> = { '/': 'Startpagina', '/privacy.html': 'Privacy' };
const DEVICES: Record<string, string> = { phone: 'Telefoon of tablet', computer: 'Computer' };

function Figure({ name, now, before }: { name: string; now: number; before: number }) {
  return (
    <div>
      <dt>
        {name}
        <br />
        <small>{count(before)} in de periode ervoor</small>
      </dt>
      <dd>{count(now)}</dd>
    </div>
  );
}

interface PartsProps {
  title: string;
  head: string;
  parts: WebsiteStats['sources'];
  label: (value: string) => string;
}

function Parts({ title, head, parts, label }: PartsProps) {
  if (parts.length === 0) return null;
  const total = parts.reduce((sum, part) => sum + part.count, 0);
  return (
    <section>
      <h2>{title}</h2>
      <div className="scroll">
        <table aria-label={title}>
          <thead>
            <tr>
              <th scope="col">{head}</th>
              <th scope="col">Aantal</th>
              <th scope="col">Deel</th>
            </tr>
          </thead>
          <tbody>
            {parts.map((part) => (
              <tr key={part.value}>
                <td>{label(part.value)}</td>
                <td>{count(part.count)}</td>
                <td>{Math.round((part.count / total) * 100)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
