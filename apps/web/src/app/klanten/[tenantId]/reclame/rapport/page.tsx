'use client';

import {
  campaignSchema,
  pageSchema,
  type ReportGroup,
  reportGroupSchema,
  reportSchema,
} from '@dsignos/contracts';
import { addDays, toLocal } from '@dsignos/scheduling';
import { useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useState } from 'react';
import { AdsNav } from '../../../../../components/ads-nav';
import { Loaded, useResource } from '../../../../../components/resource';
import { useTenant } from '../../../../../components/tenant';
import { callApi, fetchAll, fetchFile } from '../../../../../lib/api';
import { describeError } from '../../../../../lib/errors';
import { byName, count, localDate, playingTime } from '../../../../../lib/labels';

const campaignPages = pageSchema(campaignSchema);
const PERIOD = { 400: 'Kies een begin en een einde, hoogstens een jaar uit elkaar.' };

const GROUPS: Record<ReportGroup, { label: string; empty: string }> = {
  campaign: { label: 'Campagne', empty: 'Verwijderde campagne' },
  creative: { label: 'Advertentie', empty: 'Verwijderde advertentie' },
  screen: { label: 'Scherm', empty: 'Verwijderd scherm' },
  location: { label: 'Locatie', empty: 'Zonder locatie' },
  day: { label: 'Dag', empty: '' },
};

export default function ReportPage() {
  return (
    <>
      <h1>Rapport</h1>
      <AdsNav />
      <p>
        Een geverifieerde weergave betekent dat de player de advertentie van begin tot einde heeft
        getoond. Het zegt niet hoeveel mensen ze hebben gezien. Schermen zonder internet sturen hun
        weergaven later door.
      </p>
      {/* Next.js asks for this around the search parameters. */}
      <Suspense>
        <ReportScreen />
      </Suspense>
    </>
  );
}

function ReportScreen() {
  const { tenant } = useTenant();
  const parameters = useSearchParams();
  const today = toLocal(new Date(), tenant.defaultTimezone).slice(0, 10);
  const [from, setFrom] = useState(addDays(today, -29));
  const [to, setTo] = useState(today);
  const [campaignId, setCampaignId] = useState(parameters.get('campagne') ?? '');
  const [groupBy, setGroupBy] = useState<ReportGroup>(campaignId ? 'day' : 'campaign');
  const campaigns = useResource(
    useCallback(() => fetchAll('/ad-campaigns', campaignPages, tenant.id), [tenant.id]),
  );
  const query = new URLSearchParams({ from, to, ...(campaignId && { campaignId }) }).toString();
  return (
    <>
      <div className="filters">
        <label>
          Van
          <input
            type="date"
            value={from}
            max={to}
            onChange={({ target }) => setFrom(target.value)}
          />
        </label>
        <label>
          Tot en met
          <input type="date" value={to} min={from} onChange={({ target }) => setTo(target.value)} />
        </label>
        <label>
          Campagne
          <select value={campaignId} onChange={({ target }) => setCampaignId(target.value)}>
            <option value="">Alle campagnes</option>
            {campaigns.status === 'ready' &&
              byName(campaigns.data, ({ name }) => name).map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
          </select>
        </label>
        <label>
          Per
          <select
            value={groupBy}
            onChange={({ target }) => setGroupBy(reportGroupSchema.parse(target.value))}
          >
            {reportGroupSchema.options.map((value) => (
              <option key={value} value={value}>
                {GROUPS[value].label.toLowerCase()}
              </option>
            ))}
          </select>
        </label>
      </div>
      {from && to ? (
        <Results key={query} query={query} groupBy={groupBy} />
      ) : (
        <p>Kies een begin en een einde.</p>
      )}
    </>
  );
}

function Results({ query, groupBy }: { query: string; groupBy: ReportGroup }) {
  const { tenant } = useTenant();
  const report = useResource(
    useCallback(async () => {
      const path = `/reports/proof-of-play?${query}&groupBy=${groupBy}`;
      const answer = await callApi(path, 'GET', undefined, tenant.id);
      // Together, or the rows would for a moment stand under the title of another group.
      return { group: groupBy, ...reportSchema.parse(answer) };
    }, [query, groupBy, tenant.id]),
  );
  return (
    <Loaded resource={report} errors={PERIOD}>
      {({ group, rows, totals, timezone }) =>
        rows.length === 0 ? (
          <p>In deze periode is er geen reclame afgespeeld.</p>
        ) : (
          <>
            <div className="scroll">
              <table aria-label="Weergaven">
                <thead>
                  <tr>
                    <th scope="col">{GROUPS[group].label}</th>
                    <th scope="col">Geverifieerde weergaven</th>
                    <th scope="col">Speeltijd</th>
                    <th scope="col">Onderbroken</th>
                    <th scope="col">Mislukt</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id ?? row.name ?? ''}>
                      <td>
                        {(group === 'day' ? row.name && localDate(row.name) : row.name) ??
                          GROUPS[group].empty}
                      </td>
                      <Counts {...row} />
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">Totaal</th>
                    <Counts {...totals} />
                  </tr>
                </tfoot>
              </table>
            </div>
            <small>Dagen lopen van middernacht tot middernacht in {timezone}.</small>
            <Download query={query} />
          </>
        )
      }
    </Loaded>
  );
}

interface CountsProps {
  plays: number;
  interrupted: number;
  failed: number;
  playedMs: number;
}

function Counts({ plays, interrupted, failed, playedMs }: CountsProps) {
  return (
    <>
      <td>{count(plays)}</td>
      <td>{playingTime(playedMs)}</td>
      <td>{count(interrupted)}</td>
      <td>{count(failed)}</td>
    </>
  );
}

function Download({ query }: { query: string }) {
  const { tenant } = useTenant();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function download() {
    setBusy(true);
    setError(undefined);
    try {
      const { from, to } = Object.fromEntries(new URLSearchParams(query));
      const file = await fetchFile(`/reports/proof-of-play/export?${query}`, tenant.id);
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      Object.assign(link, { href: url, download: `weergaven ${from} tot ${to}.csv` });
      link.click();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setError(
        describeError(cause, { 400: 'Dit is te veel voor één bestand. Kies een kortere periode.' }),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <p>
      <button type="button" className="secondary" disabled={busy} onClick={() => void download()}>
        Downloaden als CSV
      </button>{' '}
      <small>Per dag, advertentie en scherm. Opent in Excel.</small>
      {error && <span role="alert">{error}</span>}
    </p>
  );
}
