import { logger } from '../lib/logger';
import {
  getTokenCipher,
  refreshTokenContext,
  SecretDecryptionError,
  type SecretCipher,
} from '../lib/crypto.service';
import { prisma } from '../lib/prisma';
import {
  DelegatedGrantError,
  getMailAuthAdapter,
  type DelegatedGrant,
  type MailAuthAdapter,
} from './msalMail.adapter';

/**
 * Lifecycle of each pharmacist's delegated-mail refresh token: store it
 * encrypted, exchange it for a Graph access token on demand, save the rotated
 * refresh token back, and mark it revoked when Entra ID rejects it.
 *
 * Only request-driven code (swap actions) calls getDelegatedAccessToken; the
 * cron workers never load a pharmacist's token; with EMAIL_TRANSPORT=graph_admin
 * the system provider uses the token of the admin who connected for system mail.
 */

export type DelegatedTokenResult =
  | { status: 'OK'; accessToken: string }
  /** The user never connected their mailbox (or disconnected it). */
  | { status: 'NOT_CONNECTED' }
  /** Entra ID rejected the token; the user must consent again. */
  | { status: 'REVOKED'; reason: string }
  /** Entra ID or the network failed; the token itself may still be fine. */
  | { status: 'UNAVAILABLE'; reason: string };

export interface MailConnection {
  connected: boolean;
  /** True when a token exists but was revoked: show the re-consent prompt. */
  reconnectRequired: boolean;
  revocationReason: string | null;
  lastRefreshedAt: Date | null;
  scope: string | null;
}

export interface TokenVault {
  store(userId: string, grant: Pick<DelegatedGrant, 'refreshToken' | 'scope'>): Promise<void>;
  getDelegatedAccessToken(userId: string): Promise<DelegatedTokenResult>;
  revoke(userId: string, reason: string): Promise<boolean>;
  disconnect(userId: string): Promise<void>;
  connection(userId: string): Promise<MailConnection>;
}

export function createTokenVault(
  deps: { adapter?: MailAuthAdapter; cipher?: () => SecretCipher; now?: () => Date } = {},
): TokenVault {
  const adapter = () => deps.adapter ?? getMailAuthAdapter();
  const cipher = deps.cipher ?? getTokenCipher;
  const now = deps.now ?? (() => new Date());

  /** Every write seals with a new random IV (enforced again by the database). */
  const seal = (userId: string, refreshToken: string) => {
    const { ciphertext, iv, authTag } = cipher().encrypt(refreshToken, refreshTokenContext(userId));
    return { encryptedRefreshToken: ciphertext, iv, authTag };
  };

  async function revoke(userId: string, reason: string): Promise<boolean> {
    // Conditional update: concurrent failures record the first reason only.
    const { count } = await prisma.userOAuthToken.updateMany({
      where: { userId, isRevoked: false },
      data: { isRevoked: true, revocationReason: reason.slice(0, 2000), revokedAt: now() },
    });
    if (count > 0) logger.warn({ userId, reason }, 'Delegated mail token revoked');
    return count > 0;
  }

  return {
    revoke,

    async store(userId, grant) {
      const sealed = seal(userId, grant.refreshToken);
      const fields = {
        ...sealed,
        scope: grant.scope,
        lastRefreshedAt: now(),
        isRevoked: false,
        revocationReason: null,
        revokedAt: null,
      };
      await prisma.userOAuthToken.upsert({
        where: { userId },
        create: { userId, ...fields },
        update: fields,
      });
    },

    async getDelegatedAccessToken(userId) {
      const row = await prisma.userOAuthToken.findUnique({ where: { userId } });
      if (!row) return { status: 'NOT_CONNECTED' };
      if (row.isRevoked) {
        return { status: 'REVOKED', reason: row.revocationReason ?? 'revoked' };
      }

      let refreshToken: string;
      try {
        refreshToken = cipher().decrypt(
          { ciphertext: row.encryptedRefreshToken, iv: row.iv, authTag: row.authTag },
          refreshTokenContext(userId),
        );
      } catch (err) {
        if (!(err instanceof SecretDecryptionError)) throw err;
        // Wrong key or tampered row: the token can never be read again.
        const reason = 'Stored token could not be decrypted (key changed or data altered)';
        await revoke(userId, reason);
        return { status: 'REVOKED', reason };
      }

      let grant: DelegatedGrant;
      try {
        grant = await adapter().redeemRefreshToken(refreshToken);
      } catch (err) {
        if (err instanceof DelegatedGrantError && err.revoked) {
          const reason = `${err.code}: ${err.message}`;
          await revoke(userId, reason);
          return { status: 'REVOKED', reason };
        }
        const reason = err instanceof Error ? err.message : 'Token request failed';
        logger.warn({ userId, err }, 'Delegated mail token refresh failed');
        return { status: 'UNAVAILABLE', reason };
      }

      // Rotation: persist the new refresh token (fresh IV) in this same call.
      // Skipped if the row was revoked or replaced meanwhile, so a late refresh
      // never resurrects a revoked token or overwrites a newer consent.
      await prisma.userOAuthToken.updateMany({
        where: { id: row.id, isRevoked: false, iv: row.iv },
        data: { ...seal(userId, grant.refreshToken), scope: grant.scope, lastRefreshedAt: now() },
      });
      return { status: 'OK', accessToken: grant.accessToken };
    },

    async disconnect(userId) {
      await prisma.userOAuthToken.deleteMany({ where: { userId } });
    },

    async connection(userId) {
      const row = await prisma.userOAuthToken.findUnique({
        where: { userId },
        select: { isRevoked: true, revocationReason: true, lastRefreshedAt: true, scope: true },
      });
      return {
        connected: !!row && !row.isRevoked,
        reconnectRequired: !!row?.isRevoked,
        revocationReason: row?.revocationReason ?? null,
        lastRefreshedAt: row?.lastRefreshedAt ?? null,
        scope: row?.scope ?? null,
      };
    },
  };
}

let vault: TokenVault | undefined;

export function getTokenVault(): TokenVault {
  vault ??= createTokenVault();
  return vault;
}

/** Tests swap in a vault backed by a fake MSAL adapter. */
export function setTokenVault(next: TokenVault | undefined): void {
  vault = next;
}
