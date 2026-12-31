'use client';

import { type BillingStatus, billingStatusSchema, platformInvoiceSchema } from '@dsignos/contracts';
import { type ReactNode, useCallback, useState } from 'react';
import { BillingNav } from '../../components/billing-nav';
import { ConfirmButton } from '../../components/confirm-button';
import { MonthSelect } from '../../components/month-select';
import { PlatformInvoiceCard } from '../../components/platform-invoice-card';
import { Loaded, useResource } from '../../components/resource';
import { callApi } from '../../lib/api';
import { monthLabel } from '../../lib/labels';

const loadStatus = async () => billingStatusSchema.parse(await callApi('/platform/billing'));

export default function InvoicesPage() {
  const status = useResource(loadStatus);
  return (
    <>
      <h1>Facturatie</h1>
      <BillingNav />
      <Loaded resource={status}>{(loaded) => <Month {...loaded} />}</Loaded>
    </>
  );
}

function Month({ provider, currentMonth }: BillingStatus) {
  const [month, setMonth] = useState(currentMonth);
  const invoices = useResource(
    useCallback(
      async () =>
        platformInvoiceSchema.array().parse(await callApi(`/platform/invoices?month=${month}`)),
      [month],
    ),
  );
  return (
    <>
      {provider?.mode === 'test' && (
        <Notice>
          <strong>Mollie staat in testmodus.</strong> Klanten krijgen geen echte factuur en betalen
          niets. Wat je hier verstuurt, kun je weer verwijderen.
        </Notice>
      )}
      {!provider && (
        <Notice>
          <strong>Mollie is nog niet ingesteld.</strong> Concepten worden wel gemaakt, maar je kunt
          ze nog niet versturen.
        </Notice>
      )}
      <div className="heading">
        <label className="inline">
          Maand
          <MonthSelect current={currentMonth} from={-24} to={0} value={month} onChange={setMonth} />
        </label>
        <ConfirmButton
          done="Concepten gemaakt"
          about={monthLabel(month)}
          harmless
          label="Ontbrekende concepten maken"
          question={`Concepten maken voor ${monthLabel(month)}? Er wordt niets verstuurd.`}
          confirmLabel="Ja, maken"
          onConfirm={async () => {
            await callApi('/platform/invoices/prepare', 'POST', { month });
            invoices.reload();
          }}
        />
      </div>
      <p>
        Op de eerste dag van de maand telt DSignOS de gekoppelde schermen en maakt het voor elke
        klant met een contract een concept. Jij kijkt het na en verstuurt het, of je laat dat over
        aan DSignOS bij “Automatisch versturen”.
      </p>
      <Loaded resource={invoices}>
        {(all) =>
          all.length === 0 ? (
            <p>Er zijn geen facturen voor {monthLabel(month)}.</p>
          ) : (
            <ul className="cards">
              {all.map((invoice) => (
                <li key={invoice.id}>
                  <PlatformInvoiceCard
                    invoice={invoice}
                    canSend={provider !== null}
                    testMode={provider?.mode === 'test'}
                    onChanged={invoices.reload}
                  />
                </li>
              ))}
            </ul>
          )
        }
      </Loaded>
    </>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return (
    <aside className="banner">
      <p>{children}</p>
    </aside>
  );
}
