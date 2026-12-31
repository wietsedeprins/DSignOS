'use client';

import {
  billingOverviewSchema,
  type Invoice,
  invoiceLinksSchema,
  invoiceSchema,
  pageSchema,
} from '@dsignos/contracts';
import { useCallback, useState } from 'react';
import { BillingProfileForm } from '../../../../components/billing-profile-form';
import { CollectionPart } from '../../../../components/collection-part';
import { InvoiceLines } from '../../../../components/invoice-lines';
import { PaymentHistory } from '../../../../components/platform-invoice-card';
import { Loaded, useResource } from '../../../../components/resource';
import { useTenant } from '../../../../components/tenant';
import { callApi, fetchAll } from '../../../../lib/api';
import { describeError } from '../../../../lib/errors';
import {
  count,
  euros,
  FEATURE_LABELS,
  invoiceState,
  localDate,
  monthLabel,
  periodText,
  storageText,
} from '../../../../lib/labels';

const invoicePages = pageSchema(invoiceSchema);

export default function CustomerBillingPage() {
  const { tenant, can } = useTenant();
  const resource = useResource(
    useCallback(async () => {
      const [overview, invoices] = await Promise.all([
        callApi('/billing', 'GET', undefined, tenant.id),
        fetchAll('/billing/invoices', invoicePages, tenant.id),
      ]);
      return { ...billingOverviewSchema.parse(overview), invoices };
    }, [tenant.id]),
  );
  return (
    <>
      <h1>Facturatie</h1>
      <Loaded resource={resource}>
        {({ subscription, rentals, screens, storage, profile, invoices, collection }) => (
          <>
            <div className="narrow">
              <dl>
                <dt>Abonnement</dt>
                <dd>{subscription ? subscription.plan.name : 'geen'}</dd>
                {subscription && (
                  <>
                    <dt>Prijs per scherm per maand</dt>
                    <dd>{euros(subscription.screenPriceCents)}</dd>
                  </>
                )}
                <dt>Functies bovenop de basis</dt>
                <dd>
                  {tenant.features.length === 0
                    ? 'geen'
                    : tenant.features.map((feature) => FEATURE_LABELS[feature]).join('; ')}
                </dd>
                <dt>Gekoppelde schermen</dt>
                <dd>{count(screens)}</dd>
                <dt>Opslag voor media</dt>
                <dd>{storageText(storage)}</dd>
              </dl>
              {rentals.length > 0 && (
                <>
                  <h2>Gehuurde hardware</h2>
                  <ul className="plain">
                    {rentals.map((rental) => (
                      <li key={rental.id}>
                        {count(rental.quantity)} × {rental.description},{' '}
                        {euros(rental.unitPriceCents)} per stuk per maand,{' '}
                        {periodText(rental.firstMonth, rental.lastMonth)}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <p>
                Je betaalt per maand vooraf, voor de schermen die dan gekoppeld zijn. Alle prijzen
                zijn zonder btw.
              </p>
            </div>
            <CollectionPart
              collection={collection}
              hasProfile={profile !== null}
              onChanged={resource.reload}
            />
            <h2>Facturen</h2>
            {invoices.length === 0 ? (
              <p>Er zijn nog geen facturen.</p>
            ) : (
              <ul className="cards">
                {invoices.map((invoice) => (
                  <li key={invoice.id}>
                    <InvoiceCard invoice={invoice} tenantId={tenant.id} />
                  </li>
                ))}
              </ul>
            )}
            {can('billing:manage') && (
              <div className="narrow">
                <h2>Factuurgegevens</h2>
                <BillingProfileForm
                  profile={profile}
                  onSave={async (body) => {
                    await callApi('/billing/profile', 'PUT', body, tenant.id);
                    // Automatic payment needs these details.
                    if (!profile) resource.reload();
                  }}
                />
              </div>
            )}
          </>
        )}
      </Loaded>
    </>
  );
}

function InvoiceCard({ invoice, tenantId }: { invoice: Invoice; tenantId: string }) {
  const { id, month, status, number, totalCents, dueAt } = invoice;
  const payable = ['open', 'overdue', 'reversed'].includes(status);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  /** The addresses expire, so they are asked for at the last moment. */
  async function open(link: 'payUrl' | 'pdfUrl') {
    setBusy(true);
    setError(undefined);
    try {
      const path = `/billing/invoices/${id}/links`;
      const url = invoiceLinksSchema.parse(await callApi(path, 'GET', undefined, tenantId))[link];
      if (url) window.location.assign(url);
      else setError('Dit is nog niet beschikbaar. Probeer het over enkele minuten opnieuw.');
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="heading">
        <h3>{monthLabel(month)}</h3>
        <strong>{euros(totalCents)}</strong>
      </div>
      <p>
        {[
          invoiceState(invoice),
          number && `factuur ${number}`,
          payable && dueAt && `vervalt op ${localDate(dueAt)}`,
        ]
          .filter(Boolean)
          .join(', ')}
      </p>
      <PaymentHistory invoice={invoice} />
      <InvoiceLines {...invoice} />
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        {payable && (
          <button type="button" disabled={busy} onClick={() => void open('payUrl')}>
            Betalen
          </button>
        )}
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => void open('pdfUrl')}
        >
          Factuur openen
        </button>
      </div>
    </>
  );
}
