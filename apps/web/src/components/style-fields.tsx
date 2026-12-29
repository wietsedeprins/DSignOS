'use client';

import { FONT_NAMES } from '@dsignos/app-views';
import { type Brand, builtInFontSchema, type Font, fontSchema } from '@dsignos/contracts';
import { byName } from '../lib/labels';

interface ColorProps {
  label: string;
  value: string;
  /** The colors of the house style. */
  colors: string[];
  onChange: (color: string) => void;
  disabled?: boolean;
}

export function ColorField({ label, value, colors, onChange, disabled }: ColorProps) {
  return (
    <div className="color">
      <label className="inline">
        {label}
        <input
          type="color"
          value={value}
          disabled={disabled}
          onChange={({ target }) => onChange(target.value)}
        />
      </label>
      {!disabled && colors.length > 0 && (
        <div className="swatches" role="group" aria-label={`${label} uit je huisstijl`}>
          {colors.map((color) => (
            <button
              key={color}
              type="button"
              aria-label={`Huiskleur ${color}`}
              aria-pressed={color === value}
              style={{ background: color }}
              onClick={() => onChange(color)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

interface FontProps {
  label: string;
  value: Font;
  /** The uploaded ones. */
  fonts: Brand['fonts'];
  onChange: (font: Font) => void;
  disabled?: boolean;
}

export function FontField({ label, value, fonts, onChange, disabled }: FontProps) {
  return (
    <label>
      {label}
      <select
        value={value}
        disabled={disabled}
        onChange={({ target }) => onChange(fontSchema.parse(target.value))}
      >
        {fonts.length > 0 && (
          <optgroup label="Eigen lettertypes">
            {byName(fonts, ({ name }) => name).map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </optgroup>
        )}
        <optgroup label="Standaard lettertypes">
          {builtInFontSchema.options.map((font) => (
            <option key={font} value={font}>
              {FONT_NAMES[font]}
            </option>
          ))}
        </optgroup>
      </select>
    </label>
  );
}
