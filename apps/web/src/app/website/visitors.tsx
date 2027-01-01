'use client';

import {
  type WebsiteVisit,
  websiteVisitPageSchema,
  type WebsiteVisitorStats,
  websiteVisitorStatsSchema,
} from '@dsignos/contracts';
import { type FormEvent, useCallback, useState } from 'react';
import { Loaded, useResource } from '../../components/resource';
import { callApi } from '../../lib/api';
import {
  count,
  countryName,
  durationText,
  languageName,
  nameOf,
  share,
  stepName,
} from '../../lib/website';
import { Origins, Table } from './tables';

const rounded = (value: number) => value.toLocaleString('nl-BE', { maximumFractionDigits: 1 });

/** What is only known of visitors who agreed to cookies. */
export function Visitors({ days }: { days: number }) {
  const stats = useResource(
    useCallback(
      async () =>
        websiteVisitorStatsSchema.parse(await callApi(`/platform/website/visitors?days=${days}`)),
      [days],
    ),
  );
  return (
    <section>
      <h2>Bezoekers die ja zeiden tegen cookies</h2>
      <Loaded resource={stats}>{(data) => <Numbers stats={data} />}</Loaded>
      <Visits />
    </section>
  );
}

function Numbers({ stats }: { stats: WebsiteVisitorStats }) {
  const { totals, previous, consent, countries, routes, beforeDemo } = stats;
  const said = (answer: string) => consent.find(({ value }) => value === answer)?.count ?? 0;
  const [yes, no, withdrawn] = [said('yes'), said('no'), said('withdrawn')];
  const figure = (name: string, text: (of: typeof totals) => string) => (
    <div>
      <dt>
        {name}
        {previous && (
          <>
            <br />
            <small>{text(previous)} in de periode ervoor</small>
          </>
        )}
      </dt>
      <dd>{text(totals)}</dd>
    </div>
  );
  return (
    <>
      <p>
        {yes + no === 0
          ? 'In deze periode antwoordde nog niemand op de vraag over cookies.'
          : `Van wie antwoordde, zei ${share(yes, yes + no)} ja: ${count(yes)} ja en ${count(no)} nee.`}{' '}
        {withdrawn > 0 && `${count(withdrawn)} keer trok iemand een ja weer in. `}
        De cijfers hieronder gaan alleen over wie ja zei.
      </p>
      {totals.visits > 0 && (
        <>
          <dl className="figures">
            {figure('unieke bezoekers', ({ visitors }) => count(visitors))}
            {figure('kwamen terug', ({ returning }) => count(returning))}
            {figure('bezoeken met een ja', ({ visits }) => count(visits))}
            {figure('klikten voor een demo', ({ demos }) => count(demos))}
          </dl>
          {beforeDemo && (
            <p>
              Wie voor een demo klikte, had gemiddeld {rounded(beforeDemo.visits)} bezoeken nodig,{' '}
              {beforeDemo.days < 1
                ? 'binnen één dag'
                : `verspreid over ${rounded(beforeDemo.days)} dagen`}
              .
            </p>
          )}
          <Origins
            title="Landen"
            head="Land"
            unit="Bezoekers"
            origins={countries}
            name={countryName}
          />
          <h3>Meest gevolgde wegen</h3>
          <Table
            title="Meest gevolgde wegen"
            heads={['Weg', 'Bezoeken', 'Deel']}
            rows={routes.map(({ steps, count: visits }) => [
              steps.map(stepName).join(' → '),
              count(visits),
              share(visits, totals.visits),
            ])}
          />
        </>
      )}
    </>
  );
}

const UUID = '[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}';

function Visits() {
  const [visitor, setVisitor] = useState<string>();
  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const number = new FormData(event.currentTarget).get('visitor');
    setVisitor(typeof number === 'string' ? number.trim() || undefined : undefined);
  };
  return (
    <>
      <h3>{visitor ? `Bezoeken van bezoeker ${shortOf(visitor)}` : 'Laatste bezoeken'}</h3>
      {visitor ? (
        <p>
          <button type="button" className="secondary" onClick={() => setVisitor(undefined)}>
            Toon alle bezoekers
          </button>
        </p>
      ) : (
        <form className="inline" onSubmit={search}>
          <label>
            Zoek een bezoeker op nummer
            <input name="visitor" required pattern={UUID} title="Het nummer van de privacypagina" />
          </label>
          <button type="submit" className="secondary">
            Zoeken
          </button>
        </form>
      )}
      <VisitList key={visitor ?? ''} visitor={visitor} onVisitor={setVisitor} />
    </>
  );
}

/** Enough to tell visitors apart. */
const shortOf = (visitor: string) => visitor.slice(0, 8);

interface ListProps {
  visitor: string | undefined;
  onVisitor: (visitor: string) => void;
}

/** One page, and below it the next ones once they are asked for. */
function VisitList({ visitor, onVisitor, cursor }: ListProps & { cursor?: string }) {
  const [more, setMore] = useState(false);
  const page = useResource(
    useCallback(async () => {
      const query = new URLSearchParams({
        ...(visitor && { visitor }),
        ...(cursor && { cursor }),
      });
      return websiteVisitPageSchema.parse(await callApi(`/platform/website/visits?${query}`));
    }, [visitor, cursor]),
  );
  return (
    <Loaded resource={page}>
      {({ items, nextCursor }) => (
        <>
          {items.length === 0 && <p>Geen bezoeken gevonden.</p>}
          {items.map((visit) => (
            <Visit
              key={visit.id}
              visit={visit}
              onVisitor={visitor ? undefined : () => onVisitor(visit.visitor)}
            />
          ))}
          {nextCursor && !more && (
            <button type="button" className="secondary" onClick={() => setMore(true)}>
              Toon meer bezoeken
            </button>
          )}
          {nextCursor && more && (
            <VisitList visitor={visitor} onVisitor={onVisitor} cursor={nextCursor} />
          )}
        </>
      )}
    </Loaded>
  );
}

function Visit({
  visit,
  onVisitor,
}: {
  visit: WebsiteVisit;
  onVisitor?: (() => void) | undefined;
}) {
  const seconds = visit.steps.reduce((sum, step) => sum + (step.seconds ?? 0), 0);
  const origin = visit.source ? visit.source : 'rechtstreeks';
  return (
    <details>
      <summary>
        {new Date(visit.startedAt).toLocaleString('nl-BE', {
          ...{ weekday: 'short', day: 'numeric', month: 'short' },
          ...{ hour: '2-digit', minute: '2-digit' },
        })}
        {', '}
        {countryName(visit.country)}, {nameOf('device', visit.device).toLowerCase()}, bezoek{' '}
        {visit.number}
        {visit.steps.some(({ kind }) => kind === 'demo') && <strong>, klikte voor een demo</strong>}
      </summary>
      <p>
        Kwam via {origin}
        {visit.campaign && `, campagne ${visit.campaign}`}. {nameOf('browser', visit.browser)} op{' '}
        {nameOf('system', visit.system)}, {languageName(visit.language)}.
        {seconds > 0 && ` Bleef ${durationText(seconds)}.`}
      </p>
      <ol>
        {visit.steps.map((step, index) => (
          <li key={index}>
            {stepName(step)}
            {step.seconds !== null && ` (${durationText(step.seconds)})`}
          </li>
        ))}
      </ol>
      {onVisitor && (
        <button type="button" className="secondary" onClick={onVisitor}>
          Alle bezoeken van bezoeker {shortOf(visit.visitor)}
        </button>
      )}
    </details>
  );
}
