'use client';

import { type Brand, readableOn, type ShapeElement, type TextElement } from '@dsignos/contracts';
import { ALIGN_LABELS, SHAPE_LABELS, VERTICAL_LABELS } from '../lib/labels';
import { TextHelp } from './ai';
import { NumberInput } from './number-input';
import { ColorField, FontField } from './style-fields';

interface TextProps {
  text: TextElement;
  brand: Brand;
  /** What is locked: only the look, or also the words. */
  locked: { look: boolean; words: boolean };
  onChange: (text: TextElement) => void;
}

export function TextFields({ text, brand, locked, onChange }: TextProps) {
  const change = (changes: Partial<TextElement>) => onChange({ ...text, ...changes });
  const { colors, fonts } = brand;
  return (
    <>
      <label>
        Tekst
        <textarea
          rows={3}
          maxLength={1000}
          value={text.text}
          disabled={locked.words}
          onChange={({ target }) => change({ text: target.value })}
        />
      </label>
      {!locked.words && (
        <TextHelp text={text.text} maxLength={1000} onUse={(better) => change({ text: better })} />
      )}
      <FontField
        label="Lettertype"
        value={text.font}
        fonts={fonts}
        disabled={locked.look}
        onChange={(font) => change({ font })}
      />
      <label>
        Lettergrootte
        <NumberInput
          value={text.size}
          min={8}
          max={2000}
          disabled={locked.look}
          onChange={(size) => change({ size })}
        />
      </label>
      <div className="checks">
        {(
          [
            ['bold', 'Vet'],
            ['italic', 'Schuin'],
          ] as const
        ).map(([name, label]) => (
          <label key={name} className="check">
            <input
              type="checkbox"
              checked={text[name]}
              disabled={locked.look}
              onChange={({ target }) => change({ [name]: target.checked })}
            />
            {label}
          </label>
        ))}
      </div>
      <div className="columns even">
        <label>
          Uitlijning
          <select
            value={text.align}
            disabled={locked.look}
            onChange={({ target }) => change({ align: target.value as TextElement['align'] })}
          >
            {Object.entries(ALIGN_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Hoogte in het vak
          <select
            value={text.vertical}
            disabled={locked.look}
            onChange={({ target }) => change({ vertical: target.value as TextElement['vertical'] })}
          >
            {Object.entries(VERTICAL_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ColorField
        label="Tekstkleur"
        value={text.color}
        colors={colors}
        disabled={locked.look}
        onChange={(color) => change({ color })}
      />
      <label className="check">
        <input
          type="checkbox"
          checked={text.background !== null}
          disabled={locked.look}
          onChange={({ target }) =>
            change({ background: target.checked ? readableOn(text.color) : null })
          }
        />
        Kleur achter de tekst
      </label>
      {text.background !== null && (
        <ColorField
          label="Kleur van het vak"
          value={text.background}
          colors={colors}
          disabled={locked.look}
          onChange={(background) => change({ background })}
        />
      )}
    </>
  );
}

interface ShapeProps {
  shape: ShapeElement;
  colors: string[];
  locked: boolean;
  onChange: (shape: ShapeElement) => void;
}

export function ShapeFields({ shape, colors, locked, onChange }: ShapeProps) {
  const change = (changes: Partial<ShapeElement>) => onChange({ ...shape, ...changes });
  return (
    <>
      <label>
        Vorm
        <select
          value={shape.shape}
          disabled={locked}
          onChange={({ target }) => change({ shape: target.value as ShapeElement['shape'] })}
        >
          {Object.entries(SHAPE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <ColorField
        label="Kleur"
        value={shape.color}
        colors={colors}
        disabled={locked}
        onChange={(color) => change({ color })}
      />
      <label>
        Dekking: {shape.opacity}%
        <input
          type="range"
          min={5}
          max={100}
          step={5}
          value={shape.opacity}
          disabled={locked}
          onChange={({ target }) => change({ opacity: Number(target.value) })}
        />
      </label>
      {shape.shape === 'rectangle' && (
        <label>
          Ronde hoeken
          <NumberInput
            value={shape.radius}
            min={0}
            max={2000}
            disabled={locked}
            onChange={(radius) => change({ radius })}
          />
        </label>
      )}
    </>
  );
}
