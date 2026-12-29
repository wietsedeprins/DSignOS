'use client';

import type { Catalog, Discount, Promotion, SavePromotion } from '@dsignos/contracts';
import { useState } from 'react';
import { amountText, parseAmount } from '../lib/prices';
import { ApiForm } from './api-form';
import { Weekdays } from './targets';

const MIDNIGHT = '00:00';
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
  const [allDay, setAllDay] = useState(
    fields.startTime === MIDNIGHT && fields.endTime === MIDNIGHT,
  );
  const [problem, setProblem] = useState<string>();
  const change = (changes: Partial<SavePromotion>) => {
    setFields((current) => ({ ...current, ...changes }));
    setProblem(undefined);
  };
  const { categoryIds, productIds, startTime, endTime } = fields;
  const toggle = (ids: string[], id: string, on: boolean) =>
    on ? [...ids, id] : ids.filter((it) => it !== id);

  async function submit() {
    const discount = toDiscount(type, value);
    if (!discount) {
      return setProblem(
        type === 'percent'
          ? 'Kies een korting van 1 tot 100 procent.'
          : 'Schrijf een bedrag zoals 3,50.',
      );
    }
    if (fields.weekdays.length === 0) return setProblem('Kies minstens één dag.');
    if (categoryIds.length + productIds.length === 0) {
      return setProblem('Kies minstens één categorie of product.');
    }
    await onSave({ ...fields, discount });
  }

  return (
    <ApiForm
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
              setProblem(undefined);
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
              value={value}
              inputMode={type === 'percent' ? 'numeric' : 'decimal'}
              required
              onChange={({ target }) => {
                setValue(target.value);
                setProblem(undefined);
              }}
            />
          </label>
        )}
      </div>
      <fieldset>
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
      <fieldset>
        <legend>Wanneer</legend>
        <Weekdays value={fields.weekdays} onChange={(weekdays) => change({ weekdays })} />
        <label className="check">
          <input
            type="checkbox"
            checked={allDay}
            onChange={({ target }) => {
              setAllDay(target.checked);
              change(
                target.checked
                  ? { startTime: MIDNIGHT, endTime: MIDNIGHT }
                  : { startTime: '17:00', endTime: '19:00' },
              );
            }}
          />
          De hele dag
        </label>
        {!allDay && (
          <div className="columns even">
            <label>
              Beginuur
              <input
                type="time"
                value={startTime}
                required
                onChange={({ target }) => change({ startTime: target.value })}
              />
            </label>
            <label>
              Einduur
              <input
                type="time"
                value={endTime}
                required
                onChange={({ target }) => change({ endTime: target.value })}
              />
              {endTime !== '' && endTime <= startTime && <small>Op de volgende dag</small>}
            </label>
          </div>
        )}
        <div className="columns even">
          <label>
            Eerste dag (mag leeg blijven)
            <input
              type="date"
              value={fields.firstDate ?? ''}
              onChange={({ target }) => change({ firstDate: target.value || null })}
            />
          </label>
          <label>
            Laatste dag (mag leeg blijven)
            <input
              type="date"
              min={fields.firstDate ?? undefined}
              value={fields.lastDate ?? ''}
              onChange={({ target }) => change({ lastDate: target.value || null })}
            />
          </label>
        </div>
        <small>Elk scherm volgt de klok van zijn locatie, ook zonder internet.</small>
      </fieldset>
      <label className="check">
        <input
          type="checkbox"
          checked={fields.enabled}
          onChange={({ target }) => change({ enabled: target.checked })}
        />
        Deze actie staat aan
      </label>
      {problem && <p role="alert">{problem}</p>}
    </ApiForm>
  );
}
