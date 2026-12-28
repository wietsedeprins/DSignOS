import { pairRequestSchema } from '@dsignos/contracts';
import { expect, it } from 'vitest';
import { createPairingCode, formatPairingCode } from './pairing-code.js';

it('makes different codes that the player may send in any notation', () => {
  const codes = Array.from({ length: 200 }, createPairingCode);
  expect(new Set(codes).size).toBe(200);
  for (const code of codes) {
    expect(pairRequestSchema.parse({ code: formatPairingCode(code) })).toEqual({ code });
    expect(pairRequestSchema.parse({ code: ` ${code.toLowerCase()} ` })).toEqual({ code });
  }
});
