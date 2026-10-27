import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../lib/prisma';
import { createUser, resetDatabase, type TestUser } from '../test/helpers';
import { fakeEntra } from '../test/mailFakes';
import { createTokenVault, type TokenVault } from './tokenVault.service';

let alice: TestUser;
let entra: ReturnType<typeof fakeEntra>;
let vault: TokenVault;

beforeEach(async () => {
  await resetDatabase();
  alice = await createUser('PHARMACY', { fullName: 'Alice' });
  entra = fakeEntra();
  vault = createTokenVault({ adapter: entra.adapter });
});

const row = () => prisma.userOAuthToken.findUniqueOrThrow({ where: { userId: alice.id } });
const connect = (refreshToken = 'refresh-0') =>
  vault.store(alice.id, { refreshToken, scope: 'offline_access Mail.Send User.Read' });

describe('token vault', () => {
  it('stores the refresh token encrypted, never in plain text', async () => {
    await connect('refresh-secret-value');
    const stored = await row();
    expect(stored.encryptedRefreshToken).not.toContain('refresh-secret-value');
    expect(stored.scope).toBe('offline_access Mail.Send User.Read');
    expect(await vault.connection(alice.id)).toMatchObject({
      connected: true,
      reconnectRequired: false,
    });
  });

  it('reports NOT_CONNECTED for a user without a token', async () => {
    expect(await vault.getDelegatedAccessToken(alice.id)).toEqual({ status: 'NOT_CONNECTED' });
    expect(entra.redeemed).toEqual([]);
  });

  it('exchanges the refresh token and saves the rotated one under a new IV', async () => {
    await connect('refresh-0');
    const before = await row();

    const first = await vault.getDelegatedAccessToken(alice.id);
    expect(first).toEqual({ status: 'OK', accessToken: 'access-1' });
    const after = await row();
    expect(after.iv).not.toBe(before.iv);
    expect(after.lastRefreshedAt.getTime()).toBeGreaterThanOrEqual(
      before.lastRefreshedAt.getTime(),
    );

    // The next exchange presents the rotated token, proving it was persisted.
    await vault.getDelegatedAccessToken(alice.id);
    expect(entra.redeemed).toEqual(['refresh-0', 'refresh-1']);
  });

  it('marks the token revoked on invalid_grant and stops using it', async () => {
    await connect('refresh-0');
    entra.revoke('refresh-0');

    const result = await vault.getDelegatedAccessToken(alice.id);
    expect(result).toMatchObject({ status: 'REVOKED' });
    const stored = await row();
    expect(stored.isRevoked).toBe(true);
    expect(stored.revocationReason).toContain('AADSTS700082');
    expect(stored.revokedAt).not.toBeNull();
    expect(await vault.connection(alice.id)).toMatchObject({
      connected: false,
      reconnectRequired: true,
    });

    // Revoked tokens are not sent to Entra ID again.
    expect(await vault.getDelegatedAccessToken(alice.id)).toMatchObject({ status: 'REVOKED' });
    expect(entra.redeemed).toEqual(['refresh-0']);
  });

  it('keeps the token on transient failures', async () => {
    await connect('refresh-0');
    entra.failNext();
    expect(await vault.getDelegatedAccessToken(alice.id)).toMatchObject({ status: 'UNAVAILABLE' });
    expect((await row()).isRevoked).toBe(false);
    expect(await vault.getDelegatedAccessToken(alice.id)).toMatchObject({ status: 'OK' });
  });

  it('revokes a token that no longer decrypts', async () => {
    await connect('refresh-0');
    const stored = await row();
    // Simulate a row copied from another user: valid shape, wrong owner.
    const bob = await createUser('PHARMACY');
    await vault.store(bob.id, { refreshToken: 'bob-token', scope: 'Mail.Send' });
    const bobRow = await prisma.userOAuthToken.findUniqueOrThrow({ where: { userId: bob.id } });
    await prisma.userOAuthToken.delete({ where: { userId: bob.id } });
    await prisma.userOAuthToken.update({
      where: { id: stored.id },
      data: {
        encryptedRefreshToken: bobRow.encryptedRefreshToken,
        iv: bobRow.iv,
        authTag: bobRow.authTag,
      },
    });

    expect(await vault.getDelegatedAccessToken(alice.id)).toMatchObject({ status: 'REVOKED' });
    expect((await row()).revocationReason).toContain('could not be decrypted');
    expect(entra.redeemed).toEqual([]);
  });

  it('reconnecting clears the revocation', async () => {
    await connect('refresh-0');
    await vault.revoke(alice.id, 'AADSTS700084: refresh token expired');
    await connect('refresh-new');
    expect(await row()).toMatchObject({
      isRevoked: false,
      revocationReason: null,
      revokedAt: null,
    });
    expect(await vault.getDelegatedAccessToken(alice.id)).toMatchObject({ status: 'OK' });
  });

  it('records only the first revocation reason', async () => {
    await connect();
    expect(await vault.revoke(alice.id, 'first')).toBe(true);
    expect(await vault.revoke(alice.id, 'second')).toBe(false);
    expect((await row()).revocationReason).toBe('first');
  });

  it('disconnect removes the token', async () => {
    await connect();
    await vault.disconnect(alice.id);
    expect(await vault.connection(alice.id)).toMatchObject({
      connected: false,
      reconnectRequired: false,
    });
  });
});
