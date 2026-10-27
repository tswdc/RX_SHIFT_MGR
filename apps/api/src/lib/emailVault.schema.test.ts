import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createUser, resetDatabase, type TestUser } from '../test/helpers';
import { getTokenCipher, refreshTokenContext } from './crypto.service';
import { prisma } from './prisma';

// Database-level rules from prisma/migrations/*_email_token_vault. The API will
// never break them on purpose; these tests prove the last line of defence holds.

let alice: TestUser;
let bob: TestUser;

beforeEach(async () => {
  await resetDatabase();
  alice = await createUser('PHARMACY');
  bob = await createUser('PHARMACY');
});

function sealFor(userId: string, token = 'refresh-token-value') {
  const { ciphertext, iv, authTag } = getTokenCipher().encrypt(token, refreshTokenContext(userId));
  return { encryptedRefreshToken: ciphertext, iv, authTag };
}

const storeToken = (userId: string, sealed = sealFor(userId)) =>
  prisma.userOAuthToken.create({
    data: {
      userId,
      ...sealed,
      scope: 'offline_access Mail.Send User.Read',
      lastRefreshedAt: new Date(),
    },
  });

describe('UserOAuthToken', () => {
  it('stores an encrypted token that decrypts only for its owner', async () => {
    const row = await storeToken(alice.id);
    const envelope = { ciphertext: row.encryptedRefreshToken, iv: row.iv, authTag: row.authTag };
    expect(getTokenCipher().decrypt(envelope, refreshTokenContext(alice.id))).toBe(
      'refresh-token-value',
    );
    expect(() => getTokenCipher().decrypt(envelope, refreshTokenContext(bob.id))).toThrow();
  });

  it('allows one token row per user', async () => {
    await storeToken(alice.id);
    await expect(storeToken(alice.id)).rejects.toThrow();
  });

  it('rejects an IV already used by another row', async () => {
    const first = await storeToken(alice.id);
    await expect(storeToken(bob.id, { ...sealFor(bob.id), iv: first.iv })).rejects.toThrow();
  });

  it('rejects re-encrypting a row under its existing IV', async () => {
    const row = await storeToken(alice.id);
    const next = sealFor(alice.id, 'rotated-refresh-token');
    await expect(
      prisma.userOAuthToken.update({
        where: { id: row.id },
        data: { encryptedRefreshToken: next.encryptedRefreshToken, authTag: next.authTag },
      }),
    ).rejects.toThrow(/new IV/);

    const rotated = await prisma.userOAuthToken.update({
      where: { id: row.id },
      data: { ...next, lastRefreshedAt: new Date() },
    });
    expect(rotated.iv).not.toBe(row.iv);
  });

  it.each([
    ['an IV that is not 12 hex bytes', { iv: 'ABCDEF0123456789ABCDEF01' }],
    ['an auth tag that is not 16 hex bytes', { authTag: 'xyz'.padEnd(32, '0') }],
    ['a non-base64 ciphertext', { encryptedRefreshToken: 'plain text token' }],
  ])('rejects %s', async (_label, override) => {
    await expect(storeToken(alice.id, { ...sealFor(alice.id), ...override })).rejects.toThrow();
  });

  it('records a reason and time exactly when a token is revoked', async () => {
    const row = await storeToken(alice.id);
    await expect(
      prisma.userOAuthToken.update({ where: { id: row.id }, data: { isRevoked: true } }),
    ).rejects.toThrow();

    const revoked = await prisma.userOAuthToken.update({
      where: { id: row.id },
      data: { isRevoked: true, revocationReason: 'AADSTS700082', revokedAt: new Date() },
    });
    expect(revoked.isRevoked).toBe(true);
  });

  it('is removed with its user', async () => {
    await storeToken(alice.id);
    await prisma.user.delete({ where: { id: alice.id } });
    expect(await prisma.userOAuthToken.count()).toBe(0);
  });
});

describe('EmailNotificationLog', () => {
  const key = (parts: string) => createHash('sha256').update(parts).digest('hex');

  const log = (data: Partial<Parameters<typeof prisma.emailNotificationLog.create>[0]['data']>) =>
    prisma.emailNotificationLog.create({
      data: {
        notificationType: 'SHIFT_REMINDER',
        recipientEmail: alice.email,
        subject: 'Upcoming Shift Tomorrow',
        providerUsed: 'GRAPH_API_APP',
        ...data,
      },
    });

  it('defaults to QUEUED with one attempt', async () => {
    const row = await log({});
    expect(row).toMatchObject({ deliveryStatus: 'QUEUED', attempts: 1, senderUserId: null });
  });

  it('deduplicates on the idempotency key', async () => {
    const idempotencyKey = key('assignment-1|2026-10-28|SHIFT_REMINDER');
    await log({ idempotencyKey });
    await expect(log({ idempotencyKey })).rejects.toThrow();
  });

  it('requires a sender once delegated Graph mail is SENT', async () => {
    await expect(
      log({ providerUsed: 'GRAPH_API_DELEGATED', deliveryStatus: 'SENT' }),
    ).rejects.toThrow();
    // Queued system mail for an admin mailbox: the sender is filled in on send.
    const queued = await log({ providerUsed: 'GRAPH_API_DELEGATED' });
    await expect(
      prisma.emailNotificationLog.update({
        where: { id: queued.id },
        data: { deliveryStatus: 'SENT' },
      }),
    ).rejects.toThrow(/mailbox sent it/);
    await prisma.emailNotificationLog.update({
      where: { id: queued.id },
      data: { deliveryStatus: 'SENT', senderUser: { connect: { id: alice.id } } },
    });

    const row = await log({
      providerUsed: 'GRAPH_API_DELEGATED',
      notificationType: 'SWAP_REQUEST',
      senderUser: { connect: { id: bob.id } },
    });
    expect(row.senderUserId).toBe(bob.id);
  });

  it('requires an error message on FAILED rows', async () => {
    await expect(log({ deliveryStatus: 'FAILED' })).rejects.toThrow();
    await log({ deliveryStatus: 'FAILED', errorMessage: 'SMTP 550 mailbox unavailable' });
  });

  it.each([
    ['zero attempts', { attempts: 0 }],
    ['a malformed idempotency key', { idempotencyKey: 'not-a-digest'.padEnd(64, '-') }],
    ['a recipient without an address', { recipientEmail: 'nobody' }],
  ])('rejects %s', async (_label, data) => {
    await expect(log(data)).rejects.toThrow();
  });

  it('keeps the audit row when the sender is deleted', async () => {
    const row = await log({
      notificationType: 'SWAP_CANCELLED',
      senderUser: { connect: { id: bob.id } },
      providerUsed: 'GRAPH_API_DELEGATED',
      deliveryStatus: 'SENT',
    });
    await prisma.user.delete({ where: { id: bob.id } });
    expect(await prisma.emailNotificationLog.findUnique({ where: { id: row.id } })).toMatchObject({
      senderUserId: null,
    });
  });
});
