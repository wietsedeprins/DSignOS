'use client';

import {
  DURATION_STEPS,
  type WebsiteOrigins,
  type WebsiteParts,
  websiteSectionSchema,
  type WebsiteStats,
  websiteStatsSchema,
} from '@dsignos/contracts';
import { type ReactNode, useCallback, useState } from 'react';
import { BarChart } from '../../components/bar-chart';
import { LineChart } from '../../components/line-chart';
import { Loaded, useResource } from '../../components/resource';
import { callApi } from '../../lib/api';
import { valueTicks } from '../../lib/chart';
import {
  byChannel,
  byWeekday,
  durationName,
  durationText,
  languageName,
  nameOf,
  share,
} from '../../lib/website';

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

const WEEKDAYS = ['maandag', 'dinsdag', 'woensdag', 'donderdag', 'vrijdag', 'zaterdag', 'zondag'];

function Stats({ stats }: { stats: WebsiteStats }) {
  const { totals, previous, days } = stats;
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
      <Figures now={totals} before={previous} />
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
      <Road stats={stats} />
      <h2>Waar bezoekers vandaan komen</h2>
      <div className="parts">
        <Origins title="Kanalen" head="Kanaal" origins={byChannel(stats.sources)} />
        <Origins
          title="Campagnes"
          head="Campagne"
          origins={stats.campaigns}
          name={(value) => nameOf('campaign', value)}
        >
          Nog geen. Zet achter een link naar je website bijvoorbeeld{' '}
          <code>?utm_source=flyer&amp;utm_campaign=opening</code>. Dan zie je hier wat die flyer of
          post opbrengt.
        </Origins>
      </div>
      <Origins
        title="Websites"
        head="Website"
        origins={stats.sources}
        name={(value) => nameOf('source', value)}
      />
      <h2>Wat bezoekers doen</h2>
      <div className="parts">
        <Pages pages={stats.pages} />
        <Parts
          title="Kliks"
          head="Waarop"
          parts={stats.clicks}
          name={(it) => nameOf('click', it)}
        />
        <Parts
          title="Hoelang bezoekers blijven"
          head="Tijd op de eerste pagina"
          parts={DURATION_STEPS.map((step) => ({
            value: String(step),
            count: stats.durations.find(({ value }) => value === String(step))?.count ?? 0,
          }))}
          name={durationName}
        />
      </div>
      <h2>Wanneer ze komen</h2>
      <div className="parts">
        <BarChart
          title="Bezoeken per uur van de dag"
          bars={stats.hours.map((value, hour) => ({
            name: `${hour} uur`,
            label: hour % 6 === 0 ? `${hour} u` : '',
            value,
          }))}
        />
        <BarChart
          title="Bezoeken per dag van de week"
          bars={byWeekday(days).map((value, index) => ({
            name: WEEKDAYS[index] ?? '',
            label: WEEKDAYS[index]?.slice(0, 2) ?? '',
            value,
          }))}
        />
      </div>
      <h2>Wat ze gebruiken</h2>
      <div className="parts">
        <Parts
          title="Toestellen"
          head="Toestel"
          parts={stats.devices}
          name={(it) => nameOf('device', it)}
        />
        <Parts
          title="Browsers"
          head="Browser"
          parts={stats.browsers}
          name={(it) => nameOf('browser', it)}
        />
        <Parts
          title="Systemen"
          head="Systeem"
          parts={stats.systems}
          name={(it) => nameOf('system', it)}
        />
        <Parts
          title="Talen"
          head="Taal van de browser"
          parts={stats.languages}
          name={languageName}
        />
      </div>
      <h2>Zo wordt er geteld</h2>
      <p>
        De website plaatst geen cookies, bewaart geen adressen en herkent niemand. Wie twee keer
        langskomt, telt dus als twee bezoeken, en ook je eigen bezoeken tellen mee. De tijd loopt
        tot iemand de pagina sluit of naar een ander tabblad gaat. Niet elke browser meldt dat, dus
        bij sommige bezoeken zijn de tijd en de bekeken delen niet bekend.
      </p>
      <p>
        Een klik voor een demo is een klik op je e-mailadres of telefoonnummer. Of er daarna echt
        een mail of een telefoontje kwam, is niet bekend.
      </p>
    </>
  );
}

type Totals = WebsiteStats['totals'];

function Figures({ now, before }: { now: Totals; before: Totals }) {
  const figure = (name: string, text: (totals: Totals) => string) => (
    <div>
      <dt>
        {name}
        <br />
        <small>{text(before) || 'niets bekend'} in de periode ervoor</small>
      </dt>
      <dd>{text(now) || '–'}</dd>
    </div>
  );
  return (
    <dl className="figures">
      {figure('bezoeken', ({ visits }) => count(visits))}
      {figure('bekeken pagina’s', ({ views }) => count(views))}
      {figure('gemiddelde tijd', ({ secondsPerPage }) =>
        secondsPerPage === null ? '' : durationText(secondsPerPage),
      )}
      {figure('meteen weer weg', ({ bounces, measured }) => share(bounces, measured))}
      {figure('kliks voor een demo', ({ demos }) => count(demos))}
    </dl>
  );
}

/** From the top of the first page to the question for a demo. */
function Road({ stats: { totals, sections } }: { stats: WebsiteStats }) {
  if (totals.measured === 0) return null;
  const seen = (section: string) => sections.find(({ value }) => value === section)?.count ?? 0;
  const row = (name: string, value: number) => (
    <tr key={name}>
      <td>{name}</td>
      <td>{count(value)}</td>
      <td>{share(value, totals.measured)}</td>
      <td className="meter">
        <i style={{ width: `${Math.min(100, (value / totals.measured) * 100)}%` }} />
      </td>
    </tr>
  );
  return (
    <section>
      <h2>De weg naar een demo</h2>
      <p>
        Hoeveel bezoekers elk deel van de startpagina bekeken, van boven naar onder. Meteen weer weg
        is wie binnen tien seconden vertrok zonder te klikken.
      </p>
      <div className="scroll">
        <table aria-label="De weg naar een demo">
          <thead>
            <tr>
              <th scope="col">Stap</th>
              <th scope="col">Aantal</th>
              <th scope="col">Deel</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {row('Bezoeken waarvan we dit weten', totals.measured)}
            {row('Bleven of klikten', totals.measured - totals.bounces)}
            {websiteSectionSchema.options.map((section) =>
              row(`Zagen “${nameOf('section', section)}”`, seen(section)),
            )}
            {row('Kliks voor een demo', totals.demos)}
          </tbody>
        </table>
      </div>
    </section>
  );
}

interface TableProps {
  title: string;
  head: string;
  name?: (value: string) => string;
}

const same = (value: string) => value;
/** Longer lists stay short until somebody asks for the rest. */
const SHOWN = 10;

function Origins({
  title,
  head,
  origins,
  name = same,
  children,
}: TableProps & { origins: WebsiteOrigins; children?: ReactNode }) {
  return (
    <section>
      <h3>{title}</h3>
      {origins.length === 0 ? (
        <p>{children ?? 'Nog niets geteld.'}</p>
      ) : (
        <Table
          title={title}
          heads={[head, 'Bezoeken', 'Deel', 'Kliks demo']}
          rows={origins.map(({ value, count: visits, demos }) => [
            name(value),
            count(visits),
            share(visits, sumOf(origins)),
            count(demos),
          ])}
        />
      )}
    </section>
  );
}

function Parts({ title, head, parts, name = same }: TableProps & { parts: WebsiteParts }) {
  return (
    <section>
      <h3>{title}</h3>
      {sumOf(parts) === 0 ? (
        <p>Nog niets geteld.</p>
      ) : (
        <Table
          title={title}
          heads={[head, 'Aantal', 'Deel']}
          rows={parts.map((part) => [
            name(part.value),
            count(part.count),
            share(part.count, sumOf(parts)),
          ])}
        />
      )}
    </section>
  );
}

function Pages({ pages }: Pick<WebsiteStats, 'pages'>) {
  return (
    <section>
      <h3>Pagina’s</h3>
      <Table
        title="Pagina’s"
        heads={['Pagina', 'Bekeken', 'Gemiddelde tijd']}
        rows={pages.map(({ value, count: views, seconds }) => [
          nameOf('page', value),
          count(views),
          seconds === null ? '–' : durationText(seconds),
        ])}
      />
    </section>
  );
}

const sumOf = (parts: { count: number }[]) => parts.reduce((sum, part) => sum + part.count, 0);

function Table({ title, heads, rows }: { title: string; heads: string[]; rows: string[][] }) {
  const [all, setAll] = useState(false);
  return (
    <>
      <div className="scroll">
        <table aria-label={title}>
          <thead>
            <tr>
              {heads.map((head) => (
                <th key={head} scope="col">
                  {head}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, all ? undefined : SHOWN).map((cells) => (
              <tr key={cells[0]}>
                {cells.map((cell, index) => (
                  <td key={heads[index]}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > SHOWN && !all && (
        <button type="button" className="secondary" onClick={() => setAll(true)}>
          Toon alle {rows.length}
        </button>
      )}
    </>
  );
}
