import {
  createCipheriv,
  createDecipheriv,
  createSecretKey,
  randomBytes,
  type KeyObject,
} from 'node:crypto';
import { env } from '../config/env';

/**
 * Authenticated encryption at rest (AES-256-GCM) for credential material such
 * as the Entra ID refresh tokens in UserOAuthToken.
 *
 * - The key is 32 bytes, held in a KeyObject rather than a Buffer so it cannot
 *   end up in a log or serialised error by accident.
 * - Every encryption draws a fresh random 12-byte IV, so the same plaintext
 *   never produces the same envelope and a key/IV pair is never reused.
 *   Random 96-bit IVs stay within NIST SP 800-38D's collision bound for up to
 *   2^32 encryptions under one key, far beyond one row per staff member
 *   rotated on every refresh.
 * - Decryption pins the tag length to 16 bytes, which rules out truncated-tag
 *   forgeries.
 * - A caller-supplied context string is bound as additional authenticated data
 *   (AAD). It is not stored, but decryption fails unless the same context is
 *   given, so an envelope copied to another row or purpose cannot be opened.
 */

export const ALGORITHM = 'aes-256-gcm';
export const KEY_BYTES = 32;
export const IV_BYTES = 12;
export const AUTH_TAG_BYTES = 16;

/** The three parts persisted for one encrypted secret. */
export interface EncryptedSecret {
  /** Base64 ciphertext. */
  ciphertext: string;
  /** Hex-encoded 12-byte initialization vector. */
  iv: string;
  /** Hex-encoded 16-byte GCM authentication tag. */
  authTag: string;
}

/**
 * Raised when an envelope is malformed, was encrypted under another key or
 * context, or has been tampered with. The message never contains key material
 * or plaintext.
 */
export class SecretDecryptionError extends Error {
  constructor(message = 'Encrypted secret could not be decrypted') {
    super(message);
    this.name = 'SecretDecryptionError';
  }
}

export interface SecretCipher {
  /** Encrypt `plaintext` under a new random IV, bound to `context`. */
  encrypt(plaintext: string, context: string): EncryptedSecret;
  /** Verify and decrypt an envelope produced by `encrypt` with the same context. */
  decrypt(secret: EncryptedSecret, context: string): string;
}

const HEX_KEY = /^[0-9a-fA-F]{64}$/;
const HEX_IV = new RegExp(`^[0-9a-f]{${IV_BYTES * 2}}$`);
const HEX_TAG = new RegExp(`^[0-9a-f]{${AUTH_TAG_BYTES * 2}}$`);
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/**
 * Parse a 256-bit key given as 64 hex characters. Rejects keys made of a single
 * repeated byte (e.g. all zeros), which only appear as copy-paste placeholders.
 */
export function importEncryptionKey(hex: string): KeyObject {
  if (!HEX_KEY.test(hex)) {
    throw new Error(`Encryption key must be ${KEY_BYTES * 2} hexadecimal characters (256 bits)`);
  }
  const raw = Buffer.from(hex, 'hex');
  try {
    if (raw.every((byte) => byte === raw[0])) {
      throw new Error('Encryption key must be random, not a repeated placeholder value');
    }
    return createSecretKey(raw);
  } finally {
    raw.fill(0);
  }
}

function contextBytes(context: string): Buffer {
  if (context.length === 0) throw new Error('Encryption context must not be empty');
  return Buffer.from(context, 'utf8');
}

export function createSecretCipher(key: KeyObject): SecretCipher {
  if (key.type !== 'secret' || key.symmetricKeySize !== KEY_BYTES) {
    throw new Error(`Encryption key must be a ${KEY_BYTES}-byte secret key`);
  }

  return {
    encrypt(plaintext, context) {
      if (plaintext.length === 0) throw new Error('Refusing to encrypt an empty secret');
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_BYTES });
      cipher.setAAD(contextBytes(context));
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      return {
        ciphertext: ciphertext.toString('base64'),
        iv: iv.toString('hex'),
        authTag: cipher.getAuthTag().toString('hex'),
      };
    },

    decrypt(secret, context) {
      const aad = contextBytes(context);
      if (
        !BASE64.test(secret.ciphertext) ||
        !HEX_IV.test(secret.iv) ||
        !HEX_TAG.test(secret.authTag)
      ) {
        throw new SecretDecryptionError('Encrypted secret is malformed');
      }
      try {
        const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(secret.iv, 'hex'), {
          authTagLength: AUTH_TAG_BYTES,
        });
        decipher.setAAD(aad);
        decipher.setAuthTag(Buffer.from(secret.authTag, 'hex'));
        const plaintext = Buffer.concat([
          decipher.update(Buffer.from(secret.ciphertext, 'base64')),
          decipher.final(),
        ]);
        return plaintext.toString('utf8');
      } catch {
        // Node reports a failed tag check as a generic error; never surface its
        // details, which would only help an attacker probing the envelope.
        throw new SecretDecryptionError();
      }
    },
  };
}

/** AAD for a user's refresh token: ties the envelope to its UserOAuthToken owner. */
export const refreshTokenContext = (userId: string): string =>
  `UserOAuthToken.refreshToken:${userId}`;

let tokenCipher: SecretCipher | undefined;

/** The process-wide cipher keyed by TOKEN_ENCRYPTION_KEY_HEX. */
export function getTokenCipher(): SecretCipher {
  tokenCipher ??= createSecretCipher(importEncryptionKey(env.TOKEN_ENCRYPTION_KEY_HEX));
  return tokenCipher;
}
