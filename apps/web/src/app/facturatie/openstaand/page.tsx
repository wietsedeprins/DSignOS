'use client';

import { platformInvoiceSchema } from '@dsignos/contracts';
import { BillingNav } from '../../../components/billing-nav';
import { PlatformInvoiceCard } from '../../../components/platform-invoice-card';
import { Loaded, useResource } from '../../../components/resource';
import { callApi } from '../../../lib/api';
import { euros } from '../../../lib/labels';

const load = async () =>
  platformInvoiceSchema.array().parse(await callApi('/platform/invoices/unpaid'));

export default function UnpaidPage() {
  const invoices = useResource(load);
  return (
    <>
      <h1>Openstaande facturen</h1>
      <BillingNav />
      <Loaded resource={invoices}>
        {(all) => {
          if (all.length === 0) return <p>Alle verstuurde facturen zijn betaald.</p>;
          // Nobody has to pay those from test mode.
          const total = all.reduce((sum, one) => sum + (one.test ? 0 : one.totalCents), 0);
          return (
            <>
              <p>
                Samen <strong>{euros(total)}</strong>
                {all.some((one) => one.test) && ' zonder de testfacturen'}, de oudste vervaldag
                eerst.
              </p>
              <ul className="cards">
                {all.map((invoice) => (
                  <li key={invoice.id}>
                    <PlatformInvoiceCard
                      invoice={invoice}
                      canSend={false}
                      testMode={invoice.test}
                      onChanged={invoices.reload}
                      showMonth
                    />
                  </li>
                ))}
              </ul>
            </>
          );
        }}
      </Loaded>
    </>
  );
}
