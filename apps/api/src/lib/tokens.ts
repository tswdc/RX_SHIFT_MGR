import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env';

/** A new random email-link token and the SHA-256 hex digest stored in the database. */
export function generateActionToken(): { token: string; hash: string } {
  const token = randomBytes(env.SWAP_ACTION_TOKEN_BYTES).toString('base64url');
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Constant-time comparison of a presented token with a stored hash. */
export function tokenMatches(token: string, storedHash: string | null): boolean {
  if (!storedHash) return false;
  const presented = Buffer.from(hashToken(token), 'hex');
  const stored = Buffer.from(storedHash, 'hex');
  return presented.length === stored.length && timingSafeEqual(presented, stored);
}
