'use client';

import { type AiUsage, aiUsageSchema } from '@dsignos/contracts';
import { useCallback, useState } from 'react';
import { BillingNav } from '../../../components/billing-nav';
import { MonthSelect } from '../../../components/month-select';
import { Loaded, useResource } from '../../../components/resource';
import { callApi } from '../../../lib/api';

export default function AiUsagePage() {
  // In UTC, like the limit of each customer.
  const [current] = useState(() => new Date().toISOString().slice(0, 7));
  const [month, setMonth] = useState(current);
  const usage = useResource(
    useCallback(
      async () => aiUsageSchema.parse(await callApi(`/platform/ai-usage?month=${month}`)),
      [month],
    ),
  );
  return (
    <>
      <h1>AI-verbruik</h1>
      <BillingNav />
      <p>
        Wat klanten aan de AI vroegen. Anthropic rekent dit per token aan jou door. Klanten zien
        alleen hun aantal aanvragen, en er is een limiet per maand.
      </p>
      <label className="inline">
        Maand
        <MonthSelect current={current} from={-24} to={0} value={month} onChange={setMonth} />
      </label>
      <Loaded resource={usage}>{(all) => <Usage usage={all} />}</Loaded>
    </>
  );
}

const count = (value: number) => value.toLocaleString('nl-BE');

function Usage({ usage }: { usage: AiUsage }) {
  if (usage.length === 0) return <p>Niemand gebruikte de AI in deze maand.</p>;
  const total = (of: 'requests' | 'inputTokens' | 'outputTokens') =>
    count(usage.reduce((sum, row) => sum + row[of], 0));
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">Klant</th>
            <th scope="col">Aanvragen</th>
            <th scope="col">Tokens erin</th>
            <th scope="col">Tokens eruit</th>
          </tr>
        </thead>
        <tbody>
          {usage.map(({ tenant, requests, inputTokens, outputTokens }) => (
            <tr key={tenant.id}>
              <td>{tenant.name}</td>
              <td>{count(requests)}</td>
              <td>{count(inputTokens)}</td>
              <td>{count(outputTokens)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Samen</th>
            <td>{total('requests')}</td>
            <td>{total('inputTokens')}</td>
            <td>{total('outputTokens')}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
