'use client';

import {
  type BillingStatus,
  billingStatusSchema,
  type PlatformInvoice,
  platformInvoiceSchema,
} from '@dsignos/contracts';
import Link from 'next/link';
import { type ReactNode, useCallback, useState } from 'react';
import { BillingNav } from '../../components/billing-nav';
import { ConfirmButton } from '../../components/confirm-button';
import { InvoiceLines } from '../../components/invoice-lines';
import { MonthSelect } from '../../components/month-select';
import { Loaded, useResource } from '../../components/resource';
import { callApi } from '../../lib/api';
import {
  euros,
  INVOICE_STATUS_LABELS,
  localDate,
  monthLabel,
  PEPPOL_LABELS,
} from '../../lib/labels';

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
        klant met een contract een concept. Jij kijkt het na en verstuurt het.
      </p>
      <Loaded resource={invoices}>
        {(all) =>
          all.length === 0 ? (
            <p>Er zijn geen facturen voor {monthLabel(month)}.</p>
          ) : (
            <ul className="cards">
              {all.map((invoice) => (
                <li key={invoice.id}>
                  <Card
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

interface CardProps {
  invoice: PlatformInvoice;
  canSend: boolean;
  testMode: boolean;
  onChanged: () => void;
}

function Card({ invoice, canSend, testMode, onChanged }: CardProps) {
  const { id, tenant, status, number, totalCents, dueAt, error, hasProfile, test } = invoice;
  const draft = status === 'draft';
  const act =
    (path: string, method = 'POST') =>
    async () => {
      try {
        await callApi(`/platform/invoices/${id}${path}`, method);
      } finally {
        onChanged();
      }
    };
  return (
    <>
      <div className="heading">
        <h2>
          <Link href={`/facturatie/klanten/${tenant.id}`}>{tenant.name}</Link>
        </h2>
        <strong>{euros(totalCents)}</strong>
      </div>
      <p>
        {[
          INVOICE_STATUS_LABELS[status],
          number,
          dueAt && status !== 'paid' && `vervalt op ${localDate(dueAt)}`,
          invoice.peppolStatus && PEPPOL_LABELS[invoice.peppolStatus],
          test && 'testfactuur',
        ]
          .filter(Boolean)
          .join(', ')}
      </p>
      {error && <p role="alert">{error}</p>}
      {status === 'sending' && (
        <p>Mollie heeft nog niet bevestigd. DSignOS kijkt dat binnen enkele minuten na.</p>
      )}
      <InvoiceLines {...invoice} />
      {draft && !hasProfile && (
        <p className="problem">
          Vul eerst de factuurgegevens in bij{' '}
          <Link href={`/facturatie/klanten/${tenant.id}`}>het contract van deze klant</Link>.
        </p>
      )}
      <div className="actions">
        {draft && canSend && hasProfile && totalCents > 0 && (
          <ConfirmButton
            harmless
            label="Versturen"
            question={
              testMode
                ? `Testfactuur van ${euros(totalCents)} versturen?`
                : `Factuur van ${euros(totalCents)} versturen naar ${tenant.name}? Dit kun je niet terugdraaien.`
            }
            confirmLabel="Ja, versturen"
            errors={{ 409: 'Deze factuur is al verstuurd, of er ontbreekt iets.' }}
            onConfirm={act('/send')}
          />
        )}
        {draft && (
          <ConfirmButton
            harmless
            label="Opnieuw tellen"
            question="Het concept opnieuw maken met de schermen en contracten van nu?"
            confirmLabel="Ja, opnieuw tellen"
            onConfirm={act('/renew')}
          />
        )}
        {test && status !== 'sending' && (
          <ConfirmButton
            label="Testfactuur verwijderen"
            question="Deze testfactuur verwijderen? Daarna kan er een nieuw concept komen."
            confirmLabel="Ja, verwijderen"
            onConfirm={act('', 'DELETE')}
          />
        )}
      </div>
    </>
  );
}
