'use client';

import type { Catalog, Discount, Promotion, SavePromotion } from '@dsignos/contracts';
import { useState } from 'react';
import { amountText, parseAmount } from '../lib/prices';
import { ApiForm } from './api-form';
import { HoursFields } from './hours-fields';
import { InputProblem } from '../lib/errors';

const HAPPY_HOUR: SavePromotion = {
  ...{ name: 'Happy hour', discount: { type: 'percent', percent: 20 }, enabled: true },
  ...{ weekdays: [1, 2, 3, 4, 5, 6, 7], startTime: '17:00', endTime: '19:00' },
  ...{ firstDate: null, lastDate: null, categoryIds: [], productIds: [] },
};

function fieldsOf(promotion: Promotion): SavePromotion {
  const { name, discount, weekdays, startTime, endTime, firstDate, lastDate } = promotion;
  const { enabled, categoryIds, productIds } = promotion;
  return {
    ...{ name, discount, weekdays, startTime, endTime, firstDate, lastDate },
    ...{ enabled, categoryIds, productIds },
  };
}

const valueOf = (discount: Discount): string => {
  if (discount.type === 'percent') return String(discount.percent);
  return discount.type === 'none' ? '' : amountText(discount.cents);
};

/** Null when the value does not fit. */
function toDiscount(type: Discount['type'], value: string): Discount | null {
  if (type === 'none') return { type };
  if (type === 'percent') {
    const percent = Number(value);
    return Number.isInteger(percent) && percent >= 1 && percent <= 100 ? { type, percent } : null;
  }
  const cents = parseAmount(value);
  return cents === null || (type === 'amount' && cents === 0) ? null : { type, cents };
}

interface Props {
  catalog: Catalog;
  promotion?: Promotion;
  onSave: (body: SavePromotion) => Promise<void>;
}

export function PromotionForm({ catalog, promotion, onSave }: Props) {
  const [fields, setFields] = useState(() => (promotion ? fieldsOf(promotion) : HAPPY_HOUR));
  const [type, setType] = useState(fields.discount.type);
  const [value, setValue] = useState(valueOf(fields.discount));
  const change = (changes: Partial<SavePromotion>) => {
    setFields((current) => ({ ...current, ...changes }));
  };
  const { categoryIds, productIds } = fields;
  const toggle = (ids: string[], id: string, on: boolean) =>
    on ? [...ids, id] : ids.filter((it) => it !== id);

  async function submit() {
    const discount = toDiscount(type, value);
    if (!discount) {
      throw new InputProblem(
        type === 'percent'
          ? 'Kies een korting van 1 tot 100 procent.'
          : 'Schrijf een bedrag zoals 3,50.',
        'price',
      );
    }
    if (fields.weekdays.length === 0) throw new InputProblem('Kies minstens één dag.', 'when');
    if (categoryIds.length + productIds.length === 0) {
      throw new InputProblem('Kies minstens één categorie of product.', 'products');
    }
    await onSave({ ...fields, discount });
  }

  return (
    <ApiForm
      done={promotion ? 'Actie opgeslagen' : 'Actie toegevoegd'}
      about={fields.name}
      submitLabel={promotion ? 'Actie opslaan' : 'Actie toevoegen'}
      errors={{
        400: 'Controleer de datums. Of een gekozen product is intussen verwijderd.',
        409: 'Er zijn al zoveel acties als mogelijk is. Verwijder er eerst een.',
      }}
      onSubmit={submit}
    >
      <label>
        Naam op het scherm
        <input
          value={fields.name}
          maxLength={40}
          required
          onChange={({ target }) => change({ name: target.value })}
        />
      </label>
      <div className="columns even">
        <label>
          Korting
          <select
            value={type}
            onChange={({ target }) => {
              setType(target.value as Discount['type']);
              setValue('');
            }}
          >
            <option value="percent">Percentage</option>
            <option value="amount">Bedrag eraf</option>
            <option value="price">Vaste prijs</option>
            <option value="none">Alleen tekst, zoals 1 + 1 gratis</option>
          </select>
        </label>
        {type !== 'none' && (
          <label>
            {type === 'percent' ? 'Procent' : 'Bedrag in euro'}
            <input
              data-field="price"
              value={value}
              inputMode={type === 'percent' ? 'numeric' : 'decimal'}
              required
              onChange={({ target }) => {
                setValue(target.value);
              }}
            />
          </label>
        )}
      </div>
      <fieldset data-field="products">
        <legend>Waarvoor</legend>
        {catalog.categories.map(({ id, name, products }) => {
          const whole = categoryIds.includes(id);
          const some = products.filter((product) => productIds.includes(product.id)).length;
          return (
            <div key={id}>
              <label className="check">
                <input
                  type="checkbox"
                  checked={whole}
                  onChange={({ target }) =>
                    change({
                      categoryIds: toggle(categoryIds, id, target.checked),
                      // They are in it already.
                      productIds: productIds.filter((it) => products.every((p) => p.id !== it)),
                    })
                  }
                />
                Alles in {name}
              </label>
              {!whole && products.length > 0 && (
                <details open={some > 0}>
                  <summary>Of kies uit {name}</summary>
                  <div className="checks">
                    {products.map((product) => (
                      <label key={product.id} className="check">
                        <input
                          type="checkbox"
                          checked={productIds.includes(product.id)}
                          onChange={({ target }) =>
                            change({ productIds: toggle(productIds, product.id, target.checked) })
                          }
                        />
                        {product.name}
                      </label>
                    ))}
                  </div>
                </details>
              )}
            </div>
          );
        })}
      </fieldset>
      <fieldset data-field="when">
        <legend>Wanneer</legend>
        <HoursFields value={fields} onChange={change} />
      </fieldset>
      <label className="check">
        <input
          type="checkbox"
          checked={fields.enabled}
          onChange={({ target }) => change({ enabled: target.checked })}
        />
        Deze actie staat aan
      </label>
    </ApiForm>
  );
}
