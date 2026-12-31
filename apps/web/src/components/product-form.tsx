'use client';

import {
  type Allergen,
  allergenSchema,
  type Category,
  MAX_PRICES,
  type Product,
  type SaveProduct,
} from '@dsignos/contracts';
import { useState } from 'react';
import { ALLERGEN_LABELS } from '../lib/labels';
import { amountText, parseAmount } from '../lib/prices';
import { TextHelp } from './ai';
import { ApiForm } from './api-form';
import { MediaPicker } from './media-picker';
import { InputProblem } from '../lib/errors';

interface Props {
  categories: Category[];
  categoryId: string;
  /** The product to change, or nothing for a new one. */
  product?: Product;
  onSave: (body: SaveProduct) => Promise<void>;
}

const EMPTY_PRICE = { label: '', amount: '' };

export function ProductForm({ categories, categoryId, product, onSave }: Props) {
  const [category, setCategory] = useState(categoryId);
  const [name, setName] = useState(product?.name ?? '');
  const [description, setDescription] = useState(product?.description ?? '');
  const [prices, setPrices] = useState(() =>
    product && product.prices.length > 0
      ? product.prices.map(({ label, cents }) => ({ label, amount: amountText(cents) }))
      : [EMPTY_PRICE],
  );
  const [allergens, setAllergens] = useState<Allergen[] | null>(product?.allergens ?? null);
  const [photo, setPhoto] = useState(product?.photo ?? null);
  const [choosing, setChoosing] = useState(false);
  const changePrice = (index: number, changes: Partial<typeof EMPTY_PRICE>) =>
    setPrices(prices.map((price, at) => (at === index ? { ...price, ...changes } : price)));

  async function submit() {
    const filled = prices.filter(
      ({ label, amount }) => label.trim() !== '' || amount.trim() !== '',
    );
    const read = filled.map(({ label, amount }) => ({ label, cents: parseAmount(amount) }));
    const complete = read.flatMap(({ label, cents }) => (cents === null ? [] : [{ label, cents }]));
    if (complete.length < read.length)
      throw new InputProblem('Schrijf een prijs zoals 3,50.', 'price');
    if (complete.length > 1 && complete.some(({ label }) => label.trim() === '')) {
      throw new InputProblem('Geef elke prijs een naam, zoals 25 cl en 50 cl.', 'price');
    }
    await onSave({
      categoryId: category,
      name,
      description,
      prices: complete,
      allergens,
      photoId: photo?.id ?? null,
    });
  }

  return (
    <ApiForm
      done={product ? 'Product opgeslagen' : 'Product toegevoegd'}
      about={name}
      submitLabel={product ? 'Product opslaan' : 'Product toevoegen'}
      errors={{ 409: 'Dit product staat al in deze categorie, of er zijn te veel producten.' }}
      onSubmit={submit}
    >
      <label>
        Naam van het product
        <input
          value={name}
          maxLength={120}
          required
          onChange={({ target }) => setName(target.value)}
        />
      </label>
      <label>
        Omschrijving (mag leeg blijven)
        <input
          value={description}
          maxLength={300}
          onChange={({ target }) => setDescription(target.value)}
        />
      </label>
      <TextHelp text={description} maxLength={300} onUse={setDescription} />
      {product && (
        <label>
          Categorie
          <select value={category} onChange={({ target }) => setCategory(target.value)}>
            {categories.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      <fieldset>
        <legend>Foto (mag leeg blijven)</legend>
        {photo && (
          <div className="product-photo">
            {photo.url && (
              // The image is small already, and its signed address is private to this user.
              // eslint-disable-next-line @next/next/no-img-element
              <img src={photo.url} alt="" />
            )}
            <span className="file">{photo.name}</span>
          </div>
        )}
        {choosing && (
          <MediaPicker
            kind="image"
            onPick={({ id, name, thumbnailUrl }) => {
              setPhoto({ id, name, url: thumbnailUrl ?? '' });
              setChoosing(false);
            }}
          />
        )}
        <div className="actions">
          <button type="button" className="secondary" onClick={() => setChoosing(!choosing)}>
            {choosing ? 'Toch niet kiezen' : photo ? 'Andere foto kiezen' : 'Foto kiezen'}
          </button>
          {photo && (
            <button type="button" className="secondary" onClick={() => setPhoto(null)}>
              Zonder foto
            </button>
          )}
        </div>
        <small>Te zien in een catalogus op een aanraakscherm.</small>
      </fieldset>
      <fieldset data-field="price">
        <legend>Prijs, btw inbegrepen</legend>
        {prices.map(({ label, amount }, index) => (
          <div className="columns even" key={index}>
            <label>
              Prijs in euro
              <input
                value={amount}
                inputMode="decimal"
                placeholder="3,50"
                onChange={({ target }) => changePrice(index, { amount: target.value })}
              />
            </label>
            {prices.length > 1 && (
              <label>
                Waarvoor
                <input
                  value={label}
                  maxLength={30}
                  placeholder="25 cl"
                  onChange={({ target }) => changePrice(index, { label: target.value })}
                />
              </label>
            )}
          </div>
        ))}
        <div className="actions">
          {prices.length < MAX_PRICES && (
            <button
              type="button"
              className="secondary"
              onClick={() => setPrices([...prices, EMPTY_PRICE])}
            >
              Nog een prijs, zoals klein en groot
            </button>
          )}
          {prices.length > 1 && (
            <button
              type="button"
              className="secondary"
              onClick={() => setPrices(prices.slice(0, -1))}
            >
              Laatste prijs weghalen
            </button>
          )}
        </div>
      </fieldset>
      <fieldset>
        <legend>Allergenen</legend>
        <label className="check">
          <input
            type="checkbox"
            checked={allergens !== null}
            onChange={({ target }) => setAllergens(target.checked ? [] : null)}
          />
          Ik heb de allergenen nagekeken
        </label>
        {allergens === null ? (
          <small>
            Zolang dit niet is aangevinkt, vraagt de kaart gasten om naar allergenen te vragen.
          </small>
        ) : (
          <>
            <div className="checks" role="group" aria-label="Bevat">
              {allergenSchema.options.map((allergen) => (
                <label key={allergen} className="check">
                  <input
                    type="checkbox"
                    checked={allergens.includes(allergen)}
                    onChange={({ target }) =>
                      setAllergens(
                        target.checked
                          ? [...allergens, allergen]
                          : allergens.filter((it) => it !== allergen),
                      )
                    }
                  />
                  {ALLERGEN_LABELS[allergen]}
                </label>
              ))}
            </div>
            {allergens.length === 0 && <small>Niets aangevinkt betekent: geen allergenen.</small>}
          </>
        )}
      </fieldset>
    </ApiForm>
  );
}
