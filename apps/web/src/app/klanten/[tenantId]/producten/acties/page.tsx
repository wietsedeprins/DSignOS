'use client';

import type { Catalog, Promotion } from '@dsignos/contracts';
import { isRunning, toLocal } from '@dsignos/scheduling';
import { useCallback, useState } from 'react';
import { CatalogPublish } from '../../../../../components/catalog-publish';
import { ConfirmButton } from '../../../../../components/confirm-button';
import { fetchCatalog } from '../../../../../components/menu-data';
import { ProductsNav } from '../../../../../components/products-nav';
import { PromotionForm } from '../../../../../components/promotion-form';
import { NotInPlan } from '../../../../../components/not-in-plan';
import { Loaded, useResource } from '../../../../../components/resource';
import { useTenant } from '../../../../../components/tenant';
import { callApi } from '../../../../../lib/api';
import { discountText, hoursText } from '../../../../../lib/labels';

export default function PromotionsPage() {
  const { tenant, can, has } = useTenant();
  const [added, setAdded] = useState(0);
  const catalog = useResource(useCallback(() => fetchCatalog(tenant.id), [tenant.id]));
  return (
    <>
      <h1>Acties en happy hour</h1>
      <ProductsNav />
      <p>
        Tijdens een actie wisselen de prijzen vanzelf op elke menukaart. Lopen er meer acties
        tegelijk, dan telt de laagste prijs. Kortingen worden nooit opgeteld. Wat je hier opslaat,
        komt pas op je schermen als je publiceert, samen met je producten.
      </p>
      <NotInPlan feature="promotions" />
      <Loaded resource={catalog}>
        {(loaded) => (
          <>
            <CatalogPublish publication={loaded} onDone={catalog.reload} />
            {loaded.promotions.length === 0 ? (
              <p>Er zijn nog geen acties.</p>
            ) : (
              <ul className="cards" aria-label="Acties">
                {loaded.promotions.map((promotion) => (
                  <Card
                    key={JSON.stringify(promotion)}
                    {...{ promotion, catalog: loaded, onChange: catalog.reload }}
                  />
                ))}
              </ul>
            )}
            {can('content:manage') && has('promotions') && (
              <section className="narrow">
                <h2>Actie toevoegen</h2>
                {loaded.categories.length === 0 ? (
                  <p>Voeg eerst producten toe.</p>
                ) : (
                  <PromotionForm
                    key={added}
                    catalog={loaded}
                    onSave={async (body) => {
                      await callApi('/catalog/promotions', 'POST', body, tenant.id);
                      setAdded((value) => value + 1);
                      catalog.reload();
                    }}
                  />
                )}
              </section>
            )}
          </>
        )}
      </Loaded>
    </>
  );
}

interface CardProps {
  promotion: Promotion;
  catalog: Catalog;
  onChange: () => void;
}

function Card({ promotion, catalog, onChange }: CardProps) {
  const { tenant, can, has } = useTenant();
  const { id, name, discount, enabled, categoryIds, productIds } = promotion;
  const path = `/catalog/promotions/${id}`;
  const targets = catalog.categories.flatMap((category) =>
    categoryIds.includes(category.id)
      ? [`alles in ${category.name}`]
      : category.products.filter((it) => productIds.includes(it.id)).map((it) => it.name),
  );
  const local = toLocal(new Date(), tenant.defaultTimezone);
  const state = !enabled ? 'staat uit' : isRunning(promotion, local) ? 'loopt nu' : 'loopt nu niet';
  return (
    <li>
      <h2>{name}</h2>
      <p>
        {discountText(discount)}, {hoursText(promotion)} · {state}
      </p>
      <p>
        {targets.length === 0
          ? 'Geldt nergens meer voor, want de gekozen producten zijn verwijderd.'
          : `Voor ${targets.join(', ')}.`}
      </p>
      {can('content:manage') && (
        <>
          <ConfirmButton
            done="Actie verwijderd"
            about={name}
            label="Verwijderen"
            question={`${name} definitief verwijderen?`}
            confirmLabel="Ja, verwijderen"
            onConfirm={async () => {
              await callApi(path, 'DELETE', undefined, tenant.id);
              onChange();
            }}
          />
          {has('promotions') && (
            <details>
              <summary>Wijzigen</summary>
              <PromotionForm
                {...{ catalog, promotion }}
                onSave={async (body) => {
                  await callApi(path, 'PUT', body, tenant.id);
                  onChange();
                }}
              />
            </details>
          )}
        </>
      )}
    </li>
  );
}
