'use client';

import {
  type Catalog,
  type ImportResult,
  importResultSchema,
  MAX_PRODUCTS,
} from '@dsignos/contracts';
import Link from 'next/link';
import { useState } from 'react';
import { fetchCatalog } from '../../../../../components/menu-data';
import { NotInPlan } from '../../../../../components/not-in-plan';
import { ProductsNav } from '../../../../../components/products-nav';
import { useTenant } from '../../../../../components/tenant';
import { callApi } from '../../../../../lib/api';
import { describeError } from '../../../../../lib/errors';
import { ALLERGEN_LABELS } from '../../../../../lib/labels';
import { pricesText } from '../../../../../lib/prices';
import { catalogCsv, type ImportPlan, planImport } from '../../../../../lib/product-import';
import {
  readSpreadsheet,
  SpreadsheetError,
  type SpreadsheetProblem,
} from '../../../../../lib/spreadsheet';
import { notifyDone } from '../../../../../lib/notices';

const PROBLEMS: Record<SpreadsheetProblem, string> = {
  too_large: 'Dit bestand is te groot. Hou alleen de lijst met producten over.',
  old_excel:
    'Dit is een oud Excel-bestand, of het heeft een wachtwoord. Bewaar het als .xlsx zonder wachtwoord.',
  unreadable: 'Dit bestand kunnen we niet lezen. Bewaar het in Excel opnieuw als .xlsx of .csv.',
};

const id = '00000000-0000-4000-8000-000000000000';
const EXAMPLE: Pick<Catalog, 'categories'> = {
  categories: [
    {
      ...{ id, name: 'Soepen' },
      products: [
        {
          ...{ id, name: 'Tomatensoep', description: 'Met balletjes', soldOut: false },
          ...{ prices: [{ label: '', cents: 650 }], allergens: ['gluten', 'celery'] },
          photo: null,
        },
      ],
    },
    {
      ...{ id, name: 'Bieren' },
      products: [
        {
          ...{ id, name: 'Pils', description: 'Van het vat', soldOut: false },
          prices: [
            { label: '25 cl', cents: 300 },
            { label: '50 cl', cents: 550 },
          ],
          allergens: ['gluten'],
          photo: null,
        },
      ],
    },
  ],
};

function download(name: string, catalog: Pick<Catalog, 'categories'>) {
  const url = URL.createObjectURL(new Blob([catalogCsv(catalog)], { type: 'text/csv' }));
  const link = document.createElement('a');
  Object.assign(link, { href: url, download: name });
  link.click();
  URL.revokeObjectURL(url);
}

export default function ImportPage() {
  const { tenant, can, has } = useTenant();
  const [plan, setPlan] = useState<ImportPlan>();
  const [result, setResult] = useState<ImportResult>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await work();
    } catch (cause) {
      setError(
        cause instanceof SpreadsheetError
          ? PROBLEMS[cause.problem]
          : describeError(cause, {
              409: `Er zouden te veel producten of categorieën zijn. Hoogstens ${MAX_PRODUCTS} producten in 50 categorieën.`,
            }),
      );
    } finally {
      setBusy(false);
    }
  }

  const choose = (file: File) =>
    act(async () => {
      setPlan(undefined);
      setResult(undefined);
      const found = planImport(await readSpreadsheet(file));
      if (!found) setError('Er moet een rij zijn met minstens de titels Categorie en Naam.');
      else if (found.rows.length > MAX_PRODUCTS) {
        setError(`Er staan meer dan ${MAX_PRODUCTS} producten in dit bestand.`);
      } else setPlan(found);
    });

  const save = ({ rows }: ImportPlan) =>
    act(async () => {
      const reply = await callApi('/catalog/import', 'POST', { rows }, tenant.id);
      setResult(importResultSchema.parse(reply));
      setPlan(undefined);
      notifyDone('Producten ingelezen', 'Publiceer ze om ze op je schermen te zetten.');
    });

  return (
    <>
      <h1>Producten uit Excel</h1>
      <ProductsNav />
      <p>
        Gebruik de kolommen Categorie, Naam, Omschrijving, Prijs, Allergenen en Uitverkocht. Alleen
        de eerste twee zijn verplicht. Prijzen zijn met btw.
      </p>
      <div className="actions">
        <button
          type="button"
          className="secondary"
          onClick={() => download('voorbeeld.csv', EXAMPLE)}
        >
          Voorbeeld downloaden
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() =>
            void act(async () => download('producten.csv', await fetchCatalog(tenant.id)))
          }
        >
          Mijn producten downloaden
        </button>
      </div>
      <NotInPlan feature="product_import" />
      {can('content:manage') && has('product_import') && (
        <section>
          <h2>Bestand kiezen</h2>
          <label className="drop">
            Kies een bestand van Excel (.xlsx) of een .csv
            <input
              type="file"
              accept=".xlsx,.csv"
              disabled={busy}
              onChange={({ target }) => {
                const [file] = target.files ?? [];
                // The same file can be chosen again after a correction.
                target.value = '';
                if (file) void choose(file);
              }}
            />
          </label>
          <small>
            Een product met dezelfde naam in dezelfde categorie wordt aangepast. Een lege cel
            verandert niets, en er wordt nooit iets verwijderd.
          </small>
        </section>
      )}
      {error && <p role="alert">{error}</p>}
      {result && (
        <p role="status">
          Klaar: {result.created} toegevoegd, {result.updated} aangepast, {result.unchanged}{' '}
          ongewijzigd. <Link href={`/klanten/${tenant.id}/producten`}>Bekijk je producten</Link> en
          publiceer ze om ze op je schermen te zetten.
        </p>
      )}
      {plan && <Plan plan={plan} busy={busy} onSave={() => void save(plan)} />}
    </>
  );
}

function Plan({ plan, busy, onSave }: { plan: ImportPlan; busy: boolean; onSave: () => void }) {
  const { rows, problems } = plan;
  return (
    <section>
      <h2>Controleer wat we lezen</h2>
      {problems.length > 0 && (
        <div className="banner">
          <div>
            <p>Deze rijen slaan we over. Verbeter ze in Excel en kies het bestand opnieuw.</p>
            <ul>
              {problems.map(({ line, text }) => (
                <li key={line}>
                  Rij {line}: {text}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {rows.length === 0 ? (
        <p>Er zijn geen producten om te bewaren.</p>
      ) : (
        <>
          <div className="scroll tall">
            <table>
              <thead>
                <tr>
                  <th scope="col">Categorie</th>
                  <th scope="col">Naam</th>
                  <th scope="col">Prijs</th>
                  <th scope="col">Allergenen</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ category, name, prices, allergens }) => (
                  <tr key={JSON.stringify([category, name])}>
                    <td>{category}</td>
                    <td>{name}</td>
                    <td>{pricesText(prices ?? [])}</td>
                    <td>
                      {allergens &&
                        (allergens.map((it) => ALLERGEN_LABELS[it]).join(', ') || 'geen')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            <button type="button" disabled={busy} onClick={onSave}>
              {rows.length === 1 ? '1 product bewaren' : `${rows.length} producten bewaren`}
            </button>
          </p>
        </>
      )}
    </section>
  );
}
