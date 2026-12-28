import { createHash, randomBytes } from 'node:crypto';

/** 256 random bits, so a plain hash is enough to store it safely. */
export function createToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function inFuture(milliseconds: number): Date {
  return new Date(Date.now() + milliseconds);
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
