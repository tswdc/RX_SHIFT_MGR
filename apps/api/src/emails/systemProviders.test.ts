import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../lib/prisma';
import { createUser, resetDatabase, type TestUser } from '../test/helpers';
import { fakeEntra, scriptedProvider } from '../test/mailFakes';
import { createEmailService } from './EmailService';
import { createTestSystemProvider, testOutbox } from './providers';
import { createAdminMailboxProvider } from './systemProviders';
import { createTokenVault, type TokenVault } from './tokenVault.service';

// EMAIL_TRANSPORT=graph_admin: system mail from a connected admin's mailbox.

let admin: TestUser;
let otherAdmin: TestUser;
let pharmacist: TestUser;
let entra: ReturnType<typeof fakeEntra>;
let vault: TokenVault;
let graph: ReturnType<typeof scriptedProvider<'GRAPH_API_DELEGATED'>>;

beforeEach(async () => {
  await resetDatabase();
  testOutbox.length = 0;
  admin = await createUser('ADMIN', { fullName: 'Tan', email: 'tan@pharmacy.test' });
  otherAdmin = await createUser('ADMIN', { fullName: 'Ann', email: 'ann@pharmacy.test' });
  pharmacist = await createUser('PHARMACY', { fullName: 'Bob' });
  entra = fakeEntra();
  vault = createTokenVault({ adapter: entra.adapter });
  graph = scriptedProvider('GRAPH_API_DELEGATED');
});

const connect = (user: TestUser, refreshToken: string) =>
  vault.store(user.id, { refreshToken, scope: 'offline_access Mail.Send User.Read' });

function service(adminEmail?: string, withSmtp = true) {
  return createEmailService({
    system: [
      createAdminMailboxProvider({ vault, delegated: graph.provider, adminEmail }),
      ...(withSmtp ? [createTestSystemProvider()] : []),
    ],
    delegatedEnabled: false,
    retry: { maxAttempts: 1, baseDelayMs: 0, maxDelayMs: 0 },
  });
}

const reminder = {
  type: 'SHIFT_REMINDER' as const,
  to: 'bob@pharmacy.test',
  subject: 'Upcoming shift tomorrow',
  html: '<p>Reminder</p>',
  text: 'Reminder',
};

describe('admin mailbox provider', () => {
  it("sends system mail from the admin's mailbox and records which admin", async () => {
    await connect(admin, 'tan-refresh');
    const result = await service().send(reminder);
    expect(result).toMatchObject({ status: 'SENT', provider: 'GRAPH_API_DELEGATED' });
    expect(graph.sent).toHaveLength(1);
    expect(graph.sent[0]?.replyTo).toBeUndefined();
    expect(testOutbox).toHaveLength(0);

    const [log] = await prisma.emailNotificationLog.findMany();
    expect(log).toMatchObject({
      providerUsed: 'GRAPH_API_DELEGATED',
      senderUserId: admin.id,
      deliveryStatus: 'SENT',
    });
    expect(log?.providerMessageId).toContain('via tan@pharmacy.test');
  });

  it('uses the configured admin only', async () => {
    await connect(admin, 'tan-refresh');
    await connect(otherAdmin, 'ann-refresh');
    await service('ann@pharmacy.test').send(reminder);
    expect(entra.redeemed).toEqual(['ann-refresh']);
  });

  it('skips an admin whose token was revoked and uses the next one', async () => {
    await connect(otherAdmin, 'ann-refresh');
    await connect(admin, 'tan-refresh'); // most recent: tried first
    entra.revoke('tan-refresh');
    await service().send(reminder);
    expect(entra.redeemed).toEqual(['tan-refresh', 'ann-refresh']);
    expect(await vault.connection(admin.id)).toMatchObject({ reconnectRequired: true });
    expect((await prisma.emailNotificationLog.findFirst())?.senderUserId).toBe(otherAdmin.id);
  });

  it('ignores pharmacists and deactivated admins', async () => {
    await connect(pharmacist, 'bob-refresh');
    await connect(admin, 'tan-refresh');
    await prisma.user.update({ where: { id: admin.id }, data: { isActive: false } });
    const result = await service().send(reminder);
    expect(result.provider).toBe('SMTP_FALLBACK');
    expect(entra.redeemed).toEqual([]);
  });

  it('falls back to SMTP when no admin mailbox is connected', async () => {
    const result = await service().send(reminder);
    expect(result).toMatchObject({ status: 'SENT', provider: 'SMTP_FALLBACK' });
    expect(testOutbox).toHaveLength(1);
  });

  it('logs FAILED (for the next run to retry) when there is no SMTP backup', async () => {
    const result = await service(undefined, false).send(reminder);
    expect(result.status).toBe('FAILED');
    expect((await prisma.emailNotificationLog.findFirst())?.errorMessage).toContain(
      'No admin mailbox is connected',
    );
  });

  it("keeps the pharmacist as sender when their fallback mail uses the admin's mailbox", async () => {
    await connect(admin, 'tan-refresh');
    await service().send({ ...reminder, type: 'SWAP_REQUEST', senderUserId: pharmacist.id });
    expect(graph.sent[0]?.replyTo?.address).toBe(pharmacist.email);
    expect((await prisma.emailNotificationLog.findFirst())?.senderUserId).toBe(pharmacist.id);
  });
});
