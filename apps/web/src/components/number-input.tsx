'use client';

import { useState } from 'react';

interface Props {
  value: number;
  min: number;
  max?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}

/** Takes over a number only when somebody has finished typing it, because it is then corrected. */
export function NumberInput({ value, min, max = Infinity, disabled, onChange }: Props) {
  const [typed, setTyped] = useState<string>();
  const finish = () => {
    if (typed !== undefined && typed !== '') {
      onChange(Math.min(Math.max(Math.round(Number(typed)), min), max));
    }
    setTyped(undefined);
  };
  return (
    <input
      type="number"
      min={min}
      value={typed ?? value}
      disabled={disabled}
      onChange={({ target }) => setTyped(target.value)}
      onBlur={finish}
      onKeyDown={({ key }) => {
        if (key === 'Enter') finish();
      }}
    />
  );
}
