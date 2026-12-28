import { randomInt } from 'node:crypto';
import { PAIRING_CODE_ALPHABET, PAIRING_CODE_LENGTH } from '@dsignos/contracts';

/**
 * Eight characters are 40 random bits. Entering a code takes a login and is rate limited, so
 * nobody finds the code of another waiting device within the quarter of an hour that it lives.
 */
export function createPairingCode(): string {
  return Array.from(
    { length: PAIRING_CODE_LENGTH },
    () => PAIRING_CODE_ALPHABET[randomInt(PAIRING_CODE_ALPHABET.length)],
  ).join('');
}

/** For reading and typing: "ABCD-1234". */
export function formatPairingCode(code: string): string {
  const half = PAIRING_CODE_LENGTH / 2;
  return `${code.slice(0, half)}-${code.slice(half)}`;
}
