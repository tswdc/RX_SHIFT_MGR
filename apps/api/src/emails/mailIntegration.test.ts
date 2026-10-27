import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sendShiftReminders } from '../jobs/reminders';
import { prisma } from '../lib/prisma';
import {
  api,
  assign,
  createShift,
  createTag,
  createUser,
  resetDatabase,
  type TestUser,
} from '../test/helpers';
import { fakeEntra, scriptedProvider } from '../test/mailFakes';
import { createEmailService, setEmailService } from './EmailService';
import { testOutbox } from './mailer';
import { setMailAuthAdapter } from './msalMail.adapter';
import { createTestSystemProvider } from './providers';
import { getTokenVault } from './tokenVault.service';

// The swap workflow and reminder worker, end to end through the EmailService.

let alice: TestUser;
let bob: TestUser;
let tagId: string;
let entra: ReturnType<typeof fakeEntra>;
let delegated: ReturnType<typeof scriptedProvider<'GRAPH_API_DELEGATED'>>;

beforeEach(async () => {
  await resetDatabase();
  testOutbox.length = 0;
  alice = await createUser('PHARMACY', { fullName: 'Alice' });
  bob = await createUser('PHARMACY', { fullName: 'Bob' });
  tagId = (await createTag('Morning Shift')).id;
  entra = fakeEntra();
  setMailAuthAdapter(entra.adapter);
  delegated = scriptedProvider('GRAPH_API_DELEGATED');
  setEmailService(
    createEmailService({
      system: [createTestSystemProvider()],
      delegated: delegated.provider,
      vault: getTokenVault(),
      delegatedEnabled: true,
      retry: { maxAttempts: 2, baseDelayMs: 0, maxDelayMs: 0 },
    }),
  );
  // Alice has connected her mailbox; Bob has not.
  await getTokenVault().store(alice.id, {
    refreshToken: 'refresh-0',
    scope: 'offline_access Mail.Send User.Read',
  });
});

afterEach(() => {
  setEmailService(undefined);
  setMailAuthAdapter(undefined);
});

async function swapSetup() {
  const mine = await assign((await createShift(tagId, 72)).id, alice.id);
  const theirs = await assign((await createShift(tagId, 120)).id, bob.id);
  const res = await api()
    .post('/api/swaps')
    .set('Authorization', alice.auth)
    .send({ requesterAssignmentId: mine.id, targetAssignmentId: theirs.id });
  expect(res.status).toBe(201);
  return res.body as { id: string };
}

describe('swap mail', () => {
  it("sends the request from the requester's own mailbox", async () => {
    await swapSetup();
    expect(delegated.sent).toHaveLength(1);
    expect(delegated.sent[0]).toMatchObject({
      to: bob.email,
      subject: 'Shift swap request from Alice',
    });
    // Agree / Decline links survive, as 48px tap targets.
    expect(delegated.sent[0]?.html).toContain('decision=accept');
    expect(delegated.sent[0]?.html).toContain('min-height:48px');
    expect(testOutbox).toHaveLength(0);

    const [log] = await prisma.emailNotificationLog.findMany();
    expect(log).toMatchObject({
      notificationType: 'SWAP_REQUEST',
      senderUserId: alice.id,
      providerUsed: 'GRAPH_API_DELEGATED',
      deliveryStatus: 'SENT',
    });
    expect(log?.idempotencyKey).toMatch(/^[0-9a-f]{64}$/);
  });

  it('sends a reply from a colleague without a connected mailbox via the system, Reply-To them', async () => {
    const swap = await swapSetup();
    const res = await api().post(`/api/swaps/${swap.id}/decline`).set('Authorization', bob.auth);
    expect(res.status).toBe(200);

    const reply = testOutbox.find((m) => m.to === alice.email);
    expect(reply?.replyTo).toEqual({ name: 'Bob', address: bob.email });
    expect(reply?.text).toContain('on behalf of Bob');
    expect(
      await prisma.emailNotificationLog.findFirst({ where: { notificationType: 'SWAP_RESPONSE' } }),
    ).toMatchObject({ senderUserId: bob.id, providerUsed: 'SMTP_FALLBACK' });
  });

  it('falls back with the disclaimer when the requester token was revoked', async () => {
    entra.revoke('refresh-0');
    await swapSetup();
    expect(delegated.sent).toHaveLength(0);
    expect(testOutbox[0]?.text).toContain(
      'This message was sent by the system on behalf of Alice due to an expired authorization session.',
    );
    const status = await api().get('/api/mail-consent').set('Authorization', alice.auth);
    expect(status.body).toMatchObject({ connected: false, reconnectRequired: true });
  });
});

describe('reminder worker', () => {
  it('sends each reminder once, as a system notice, without loading user tokens', async () => {
    const shift = await createShift(tagId, 24);
    const assignment = await assign(shift.id, alice.id);

    expect(await sendShiftReminders()).toEqual({ sent: 1, failed: 0 });
    // A rerun after the claim was lost (e.g. crash between send and commit).
    await prisma.shiftAssignment.update({
      where: { id: assignment.id },
      data: { reminderSent: false },
    });
    await sendShiftReminders();

    expect(testOutbox.filter((m) => m.to === alice.email)).toHaveLength(1);
    expect(delegated.sent).toHaveLength(0);
    expect(entra.redeemed).toEqual([]);
    expect(await prisma.emailNotificationLog.findMany()).toMatchObject([
      { notificationType: 'SHIFT_REMINDER', senderUserId: null, deliveryStatus: 'SENT' },
    ]);
  });
});
