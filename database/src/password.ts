import { hash, verify } from '@node-rs/argon2';

// OWASP's minimum for Argon2id, which is this library's default algorithm.
const OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

let unusableHash: Promise<string> | undefined;

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTIONS);
}

/**
 * Without a stored hash this still does the same work, so the response time does not reveal
 * whether an account exists.
 */
export async function verifyPassword(stored: string | null, password: string): Promise<boolean> {
  unusableHash ??= hashPassword('no account has this password');
  const matches = await verify(stored ?? (await unusableHash), password);
  return stored !== null && matches;
}
