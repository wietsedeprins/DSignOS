'use client';

import Link from 'next/link';
import { useCallback } from 'react';
import { Check, Choice, type Of, Title } from './app-form';
import { fetchCatalog } from './menu-data';
import { MoveButtons } from './move-buttons';
import { Loaded, useResource } from './resource';
import { useTenant } from './tenant';

const COLUMNS = ['1', '2', '3', '4'] as const;

export function MenuSettings({ settings, set }: Of<'menu'>) {
  const { tenant } = useTenant();
  const catalog = useResource(useCallback(() => fetchCatalog(tenant.id), [tenant.id]));
  const { title, categoryIds, columns, showDescriptions, showAllergens, soldOut } = settings;
  const products = `/klanten/${tenant.id}/producten`;
  return (
    <>
      <Title value={title} set={set} hint="Bijvoorbeeld: Onze bieren." />
      <fieldset>
        <legend>Categorieën</legend>
        <Loaded resource={catalog}>
          {({ categories }) => {
            const chosen = categoryIds.flatMap((id) => categories.find((it) => it.id === id) ?? []);
            const others = categories.filter(({ id }) => !categoryIds.includes(id));
            const move = (from: number, to: number) => {
              const next = [...categoryIds];
              next.splice(to, 0, ...next.splice(from, 1));
              set({ categoryIds: next });
            };
            return (
              <>
                {categories.length === 0 && (
                  <p>
                    Er zijn nog geen producten. <Link href={products}>Vul ze eerst in</Link>.
                  </p>
                )}
                {[...chosen, ...others].map(({ id, name, products }) => {
                  const index = categoryIds.indexOf(id);
                  return (
                    <div className="line" key={id}>
                      <Check
                        label={`${name} (${products.length})`}
                        value={index >= 0}
                        onChange={(on) =>
                          set({
                            categoryIds: on
                              ? [...categoryIds, id]
                              : categoryIds.filter((it) => it !== id),
                          })
                        }
                      />
                      {index >= 0 && (
                        <MoveButtons
                          name={name}
                          index={index}
                          count={chosen.length}
                          onMove={(to) => move(index, to)}
                        />
                      )}
                    </div>
                  );
                })}
              </>
            );
          }}
        </Loaded>
        <small>
          Prijzen en uitverkocht pas je aan bij <Link href={products}>Producten</Link>. Deze kaart
          volgt vanzelf.
        </small>
      </fieldset>
      <Choice
        label="Kolommen"
        value={String(columns)}
        options={COLUMNS.map((value) => [value, value])}
        onChange={(value) => set({ columns: Number(value) })}
      />
      <Check
        label="Omschrijvingen tonen"
        value={showDescriptions}
        onChange={(on) => set({ showDescriptions: on })}
      />
      <Check
        label="Allergenen tonen"
        value={showAllergens}
        onChange={(on) => set({ showAllergens: on })}
      />
      <Choice
        label="Wat uitverkocht is"
        value={soldOut}
        options={[
          ['strike', 'Doorstrepen'],
          ['hide', 'Van de kaart halen'],
        ]}
        onChange={(value) => set({ soldOut: value })}
      />
    </>
  );
}
