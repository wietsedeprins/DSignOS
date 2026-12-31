'use client';

import { callApi } from '../lib/api';
import { ApiForm, field } from './api-form';
import { useTenant } from './tenant';

/** Links a device to a player, with the code that the device shows. */
export function PairForm({ playerId, onPaired }: { playerId: string; onPaired: () => void }) {
  const { tenant } = useTenant();
  return (
    <ApiForm
      done="Toestel gekoppeld"
      submitLabel="Koppelen"
      errors={{
        400: 'Deze code klopt niet of is verlopen. Kijk of het scherm een nieuwe code toont.',
      }}
      onSubmit={async (data) => {
        await callApi(
          `/players/${encodeURIComponent(playerId)}/pair`,
          'POST',
          { code: field(data, 'code') },
          tenant.id,
        );
        onPaired();
      }}
    >
      <label>
        Code op het scherm
        <input
          name="code"
          className="code"
          placeholder="ABCD-1234"
          maxLength={20}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          required
        />
      </label>
    </ApiForm>
  );
}
