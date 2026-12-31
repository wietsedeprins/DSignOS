'use client';

import type { Invoice, PlatformInvoice } from '@dsignos/contracts';
import Link from 'next/link';
import { callApi } from '../lib/api';
import { euros, invoiceState, localDate, monthLabel, PEPPOL_LABELS } from '../lib/labels';
import { ConfirmButton } from './confirm-button';
import { InvoiceLines } from './invoice-lines';

interface Props {
  invoice: PlatformInvoice;
  canSend: boolean;
  testMode: boolean;
  onChanged: () => void;
  /** For a list with invoices of several months. */
  showMonth?: boolean;
}

/** An invoice as staff see it, with what they can do. */
export function PlatformInvoiceCard({ invoice, canSend, testMode, onChanged, showMonth }: Props) {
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
          showMonth && monthLabel(invoice.month),
          invoiceState(invoice),
          number,
          dueAt && status !== 'paid' && `vervalt op ${localDate(dueAt)}`,
          invoice.peppolStatus && PEPPOL_LABELS[invoice.peppolStatus],
          test && 'testfactuur',
        ]
          .filter(Boolean)
          .join(', ')}
      </p>
      <PaymentHistory invoice={invoice} />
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
            done="Factuur verstuurd"
            about={tenant.name}
            harmless
            label="Versturen"
            question={
              testMode
                ? `Testfactuur van ${euros(totalCents)} versturen?`
                : `Factuur van ${euros(totalCents)} versturen naar ${tenant.name}? Dit kun je niet terugdraaien.`
            }
            confirmLabel="Ja, versturen"
            errors={{
              409: 'Deze factuur is al verstuurd, of er ontbreekt iets.',
              502: 'Mollie antwoordt nu niet. Er is niets verstuurd. Probeer het later opnieuw.',
            }}
            onConfirm={act('/send')}
          />
        )}
        {draft && (
          <ConfirmButton
            done="Concept opnieuw geteld"
            about={tenant.name}
            harmless
            label="Opnieuw tellen"
            question="Het concept opnieuw maken met de schermen en contracten van nu?"
            confirmLabel="Ja, opnieuw tellen"
            onConfirm={act('/renew')}
          />
        )}
        {test && status !== 'sending' && (
          <ConfirmButton
            done="Testfactuur verwijderd"
            about={tenant.name}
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

/** What went wrong with the payment, and which reminders went out. */
export function PaymentHistory({ invoice }: { invoice: Invoice }) {
  const { automatic, paymentFailedAt, remindedAt, status } = invoice;
  const waiting = ['open', 'overdue', 'reversed'].includes(status);
  return (
    <>
      {waiting && automatic && paymentFailedAt && (
        <p>Automatisch innen is niet gelukt of teruggevraagd op {localDate(paymentFailedAt)}.</p>
      )}
      {remindedAt.length > 0 && (
        <p>
          {remindedAt.length === 1 ? 'Herinnering' : 'Herinneringen'} verstuurd op{' '}
          {remindedAt.map((at) => localDate(at)).join(', ')}.
        </p>
      )}
    </>
  );
}
