'use client';

import { type Catalog, type Category, nameKey, type Product } from '@dsignos/contracts';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { ApiForm, field } from '../../../../components/api-form';
import { CatalogPublish } from '../../../../components/catalog-publish';
import { ConfirmButton } from '../../../../components/confirm-button';
import { fetchCatalog } from '../../../../components/menu-data';
import { MoveButtons } from '../../../../components/move-buttons';
import { ProductForm } from '../../../../components/product-form';
import { ProductsNav } from '../../../../components/products-nav';
import { Loaded, useResource } from '../../../../components/resource';
import { useTenant } from '../../../../components/tenant';
import { callApi } from '../../../../lib/api';
import { describeError } from '../../../../lib/errors';
import { ALLERGEN_LABELS } from '../../../../lib/labels';
import { pricesText } from '../../../../lib/prices';
import { notifyDone, notifyFailed } from '../../../../lib/notices';

export default function ProductsPage() {
  const { tenant, can } = useTenant();
  const catalog = useResource(useCallback(() => fetchCatalog(tenant.id), [tenant.id]));
  return (
    <>
      <h1>Producten</h1>
      <ProductsNav />
      <p>
        Vul gerechten, dranken of artikelen hier één keer in. Toon ze met de app{' '}
        <Link href={`/klanten/${tenant.id}/apps`}>Menukaart of prijslijst</Link>. Wat je hier
        opslaat, komt pas op je schermen als je publiceert. Alleen Uitverkocht werkt meteen.
      </p>
      <Loaded resource={catalog}>
        {(loaded) => (
          <>
            <CatalogPublish publication={loaded} onDone={catalog.reload} />
            <Products catalog={loaded} onChange={catalog.reload} />
          </>
        )}
      </Loaded>
      {!can('content:manage') && <p>Je rol laat niet toe om iets te wijzigen.</p>}
    </>
  );
}

function Products({ catalog, onChange }: { catalog: Catalog; onChange: () => void }) {
  const { tenant, can } = useTenant();
  const [search, setSearch] = useState('');
  const [added, setAdded] = useState(0);
  const { categories } = catalog;
  const wanted = nameKey(search);
  const total = categories.reduce((sum, { products }) => sum + products.length, 0);
  return (
    <>
      {total > 0 && (
        <label className="narrow">
          Zoeken
          <input
            type="search"
            value={search}
            placeholder="Bijvoorbeeld: dagsoep"
            onChange={({ target }) => setSearch(target.value)}
          />
        </label>
      )}
      {categories.length === 0 && (
        <p>
          Er staat nog niets. Begin met een categorie, of{' '}
          <Link href={`/klanten/${tenant.id}/producten/import`}>haal alles uit Excel</Link>.
        </p>
      )}
      {categories.map((category, index) => {
        const found = category.products.filter(({ name }) => nameKey(name).includes(wanted));
        if (wanted !== '' && found.length === 0) return null;
        return (
          <CategorySection
            key={category.id}
            {...{ category, categories, index, onChange, found }}
            isSearching={wanted !== ''}
          />
        );
      })}
      {can('content:manage') && wanted === '' && (
        <section className="narrow">
          <h2>Categorie toevoegen</h2>
          <ApiForm
            done="Categorie toegevoegd"
            about={(data) => field(data, 'name')}
            key={added}
            submitLabel="Categorie toevoegen"
            errors={{ 409: 'Deze categorie bestaat al, of er zijn te veel categorieën.' }}
            onSubmit={async (data) => {
              const body = { name: field(data, 'name') };
              await callApi('/catalog/categories', 'POST', body, tenant.id);
              setAdded((value) => value + 1);
              onChange();
            }}
          >
            <label>
              Naam van de categorie
              <input name="name" maxLength={120} placeholder="Soepen" required />
            </label>
          </ApiForm>
        </section>
      )}
    </>
  );
}

interface SectionProps {
  category: Category;
  categories: Category[];
  index: number;
  /** The products that fit what somebody is looking for. */
  found: Product[];
  isSearching: boolean;
  onChange: () => void;
}

const moved = (items: { id: string }[], from: number, to: number): string[] => {
  const ids = items.map(({ id }) => id);
  ids.splice(to, 0, ...ids.splice(from, 1));
  return ids;
};

function CategorySection(props: SectionProps) {
  const { category, categories, index, found, isSearching, onChange } = props;
  const { tenant, can } = useTenant();
  const { id, name, products } = category;
  const manage = can('content:manage');
  const [added, setAdded] = useState(0);
  const [editing, setEditing] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const path = `/catalog/categories/${id}`;

  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await work();
    } catch (cause) {
      const text = describeError(cause, {
        409: 'Iemand heeft de lijst intussen aangepast. Probeer opnieuw.',
      });
      setError(text);
      notifyFailed('Niet gelukt', text);
    } finally {
      setBusy(false);
      onChange();
    }
  }

  return (
    <section aria-label={name}>
      <div className="heading category">
        <h2>{name}</h2>
        {manage && !isSearching && (
          <MoveButtons
            {...{ name, index }}
            count={categories.length}
            disabled={busy}
            onMove={(to) =>
              void act(() =>
                callApi('/catalog/order', 'PUT', { ids: moved(categories, index, to) }, tenant.id),
              )
            }
          />
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {products.length === 0 && <p>Nog geen producten in deze categorie.</p>}
      <ul className="items" aria-label={`Producten in ${name}`}>
        {found.map((product) => (
          <li key={product.id} data-sold-out={product.soldOut || undefined}>
            <span className="what">
              <strong>{product.name}</strong>
              {product.description && <small>{product.description}</small>}
              <small>{allergensText(product)}</small>
            </span>
            <span>{pricesText(product.prices) || 'Geen prijs'}</span>
            {manage ? (
              <>
                <button
                  type="button"
                  className={product.soldOut ? undefined : 'secondary'}
                  aria-label={`${product.name} ${product.soldOut ? 'weer beschikbaar' : 'uitverkocht'}`}
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      const body = { soldOut: !product.soldOut };
                      await callApi(
                        `/catalog/products/${product.id}/sold-out`,
                        'PUT',
                        body,
                        tenant.id,
                      );
                      notifyDone(body.soldOut ? 'Uitverkocht' : 'Weer beschikbaar', product.name);
                    })
                  }
                >
                  {product.soldOut ? 'Weer beschikbaar' : 'Uitverkocht'}
                </button>
                <button
                  type="button"
                  className="secondary"
                  aria-label={`${product.name} wijzigen`}
                  aria-expanded={editing === product.id}
                  onClick={() => setEditing(editing === product.id ? undefined : product.id)}
                >
                  Wijzigen
                </button>
                {!isSearching && (
                  <MoveButtons
                    name={product.name}
                    index={products.indexOf(product)}
                    count={products.length}
                    disabled={busy}
                    onMove={(to) =>
                      void act(() => {
                        const ids = moved(products, products.indexOf(product), to);
                        return callApi(`${path}/order`, 'PUT', { ids }, tenant.id);
                      })
                    }
                  />
                )}
              </>
            ) : (
              product.soldOut && <span>Uitverkocht</span>
            )}
            {manage && editing === product.id && (
              <div className="edit">
                <ProductForm
                  {...{ categories, product }}
                  categoryId={id}
                  onSave={async (body) => {
                    await callApi(`/catalog/products/${product.id}`, 'PUT', body, tenant.id);
                    setEditing(undefined);
                    onChange();
                  }}
                />
                <hr />
                <ConfirmButton
                  done="Product verwijderd"
                  about={product.name}
                  label="Product verwijderen"
                  question={`${product.name} definitief verwijderen?`}
                  confirmLabel="Ja, verwijderen"
                  onConfirm={async () => {
                    await callApi(
                      `/catalog/products/${product.id}`,
                      'DELETE',
                      undefined,
                      tenant.id,
                    );
                    onChange();
                  }}
                />
              </div>
            )}
          </li>
        ))}
      </ul>
      {manage && !isSearching && (
        <>
          <details>
            <summary>Product toevoegen aan {name}</summary>
            <div className="narrow">
              <ProductForm
                key={added}
                categories={categories}
                categoryId={id}
                onSave={async (body) => {
                  await callApi('/catalog/products', 'POST', body, tenant.id);
                  setAdded((value) => value + 1);
                  onChange();
                }}
              />
            </div>
          </details>
          <details>
            <summary>Categorie {name} wijzigen</summary>
            <div className="narrow">
              <ApiForm
                done="Naam opgeslagen"
                about={(data) => field(data, 'name')}
                submitLabel="Naam opslaan"
                errors={{ 409: 'Er is al een categorie met deze naam.' }}
                onSubmit={async (data) => {
                  await callApi(path, 'PUT', { name: field(data, 'name') }, tenant.id);
                  onChange();
                }}
              >
                <label>
                  Naam
                  <input name="name" defaultValue={name} maxLength={120} required />
                </label>
              </ApiForm>
              {products.length === 0 && (
                <ConfirmButton
                  done="Categorie verwijderd"
                  about={name}
                  label="Categorie verwijderen"
                  question={`${name} definitief verwijderen?`}
                  confirmLabel="Ja, verwijderen"
                  errors={{
                    409: 'Een menukaart toont deze categorie nog. Haal ze daar eerst weg.',
                  }}
                  onConfirm={async () => {
                    await callApi(path, 'DELETE', undefined, tenant.id);
                    onChange();
                  }}
                />
              )}
            </div>
          </details>
        </>
      )}
    </section>
  );
}

function allergensText({ allergens }: Product): string {
  if (allergens === null) return 'Allergenen nog niet nagekeken';
  if (allergens.length === 0) return 'Geen allergenen';
  return `Bevat: ${allergens.map((it) => ALLERGEN_LABELS[it]).join(', ')}`;
}
