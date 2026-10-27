import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createSecretCipher,
  getTokenCipher,
  importEncryptionKey,
  refreshTokenContext,
  SecretDecryptionError,
  type EncryptedSecret,
} from './crypto.service';

const newCipher = () => createSecretCipher(importEncryptionKey(randomBytes(32).toString('hex')));
const cipher = newCipher();
const CONTEXT = refreshTokenContext('7d4b7a1e-3f9c-4d2a-9b8e-1c2d3e4f5a6b');
const TOKEN = '0.AXoA-refresh-token.with~symbols_and ünïcödé';

/** Flip one bit of a hex or base64 field. */
function flip(value: string, encoding: 'hex' | 'base64'): string {
  const bytes = Buffer.from(value, encoding);
  bytes[0] = (bytes[0] ?? 0) ^ 0x01;
  return bytes.toString(encoding);
}

describe('importEncryptionKey', () => {
  it('accepts 64 hex characters in either case', () => {
    const hex = randomBytes(32).toString('hex');
    expect(importEncryptionKey(hex).symmetricKeySize).toBe(32);
    expect(importEncryptionKey(hex.toUpperCase()).symmetricKeySize).toBe(32);
  });

  it.each([
    ['too short', 'ab'.repeat(31)],
    ['too long', 'ab'.repeat(33)],
    ['not hex', 'zz'.repeat(32)],
    ['empty', ''],
  ])('rejects a key that is %s', (_label, hex) => {
    expect(() => importEncryptionKey(hex)).toThrow(/64 hexadecimal characters/);
  });

  it('rejects placeholder keys made of one repeated byte', () => {
    expect(() => importEncryptionKey('0'.repeat(64))).toThrow(/random/);
    expect(() => importEncryptionKey('ff'.repeat(32))).toThrow(/random/);
  });
});

describe('createSecretCipher', () => {
  it('round-trips a secret with the same context', () => {
    const sealed = cipher.encrypt(TOKEN, CONTEXT);
    expect(cipher.decrypt(sealed, CONTEXT)).toBe(TOKEN);
  });

  it('produces the persisted envelope shape', () => {
    const sealed = cipher.encrypt(TOKEN, CONTEXT);
    expect(sealed.iv).toMatch(/^[0-9a-f]{24}$/);
    expect(sealed.authTag).toMatch(/^[0-9a-f]{32}$/);
    expect(sealed.ciphertext).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
    expect(sealed.ciphertext).not.toContain('refresh-token');
  });

  it('uses a fresh IV for every encryption, even of the same plaintext', () => {
    const envelopes = Array.from({ length: 1000 }, () => cipher.encrypt(TOKEN, CONTEXT));
    expect(new Set(envelopes.map((e) => e.iv)).size).toBe(envelopes.length);
    expect(new Set(envelopes.map((e) => e.ciphertext)).size).toBe(envelopes.length);
  });

  it.each<[string, (s: EncryptedSecret) => EncryptedSecret]>([
    ['ciphertext', (s) => ({ ...s, ciphertext: flip(s.ciphertext, 'base64') })],
    ['IV', (s) => ({ ...s, iv: flip(s.iv, 'hex') })],
    ['auth tag', (s) => ({ ...s, authTag: flip(s.authTag, 'hex') })],
  ])('detects a tampered %s', (_label, tamper) => {
    const sealed = cipher.encrypt(TOKEN, CONTEXT);
    expect(() => cipher.decrypt(tamper(sealed), CONTEXT)).toThrow(SecretDecryptionError);
  });

  it('refuses an envelope moved to another context (another user)', () => {
    const sealed = cipher.encrypt(TOKEN, CONTEXT);
    expect(() =>
      cipher.decrypt(sealed, refreshTokenContext('00000000-0000-4000-8000-000000000000')),
    ).toThrow(SecretDecryptionError);
  });

  it('refuses an envelope sealed under a different key', () => {
    const sealed = newCipher().encrypt(TOKEN, CONTEXT);
    expect(() => cipher.decrypt(sealed, CONTEXT)).toThrow(SecretDecryptionError);
  });

  it('rejects truncated auth tags and malformed fields before decrypting', () => {
    const sealed = cipher.encrypt(TOKEN, CONTEXT);
    for (const bad of [
      { ...sealed, authTag: sealed.authTag.slice(0, 8) },
      { ...sealed, iv: sealed.iv.slice(0, 16) },
      { ...sealed, iv: sealed.iv.toUpperCase().replace(/[0-9]/g, 'G') },
      { ...sealed, ciphertext: '' },
      { ...sealed, ciphertext: 'not base64!' },
    ]) {
      expect(() => cipher.decrypt(bad, CONTEXT)).toThrow(/malformed/);
    }
  });

  it('never leaks plaintext or key details in decryption errors', () => {
    const sealed = cipher.encrypt(TOKEN, CONTEXT);
    try {
      cipher.decrypt({ ...sealed, authTag: flip(sealed.authTag, 'hex') }, CONTEXT);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(SecretDecryptionError);
      expect((error as Error).message).toBe('Encrypted secret could not be decrypted');
    }
  });

  it('requires a non-empty plaintext and context', () => {
    expect(() => cipher.encrypt('', CONTEXT)).toThrow(/empty secret/);
    expect(() => cipher.encrypt(TOKEN, '')).toThrow(/context/);
    expect(() => cipher.decrypt(cipher.encrypt(TOKEN, CONTEXT), '')).toThrow(/context/);
  });
});

describe('getTokenCipher', () => {
  it('is keyed from TOKEN_ENCRYPTION_KEY_HEX and reused', () => {
    const first = getTokenCipher();
    expect(getTokenCipher()).toBe(first);
    expect(first.decrypt(first.encrypt(TOKEN, CONTEXT), CONTEXT)).toBe(TOKEN);
  });
});
