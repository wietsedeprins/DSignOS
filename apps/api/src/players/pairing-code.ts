import { randomInt } from 'node:crypto';
import { PAIRING_CODE_ALPHABET, PAIRING_CODE_LENGTH } from '@dsignos/contracts';

/**
 * Ten characters are 50 random bits. That makes guessing pointless while the code is valid, and
 * finding the code behind a leaked hash takes far longer than the quarter of an hour it lives.
 */
export function createPairingCode(): string {
  return Array.from(
    { length: PAIRING_CODE_LENGTH },
    () => PAIRING_CODE_ALPHABET[randomInt(PAIRING_CODE_ALPHABET.length)],
  ).join('');
}

/** For reading and typing: "ABCDE-12345". */
export function formatPairingCode(code: string): string {
  const half = PAIRING_CODE_LENGTH / 2;
  return `${code.slice(0, half)}-${code.slice(half)}`;
}
