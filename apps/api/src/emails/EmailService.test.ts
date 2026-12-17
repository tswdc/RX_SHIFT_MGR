import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../lib/prisma';
import { createUser, resetDatabase, type TestUser } from '../test/helpers';
import {
  fakeEntra,
  forbiddenMailbox,
  permanent,
  scriptedProvider,
  throttled,
} from '../test/mailFakes';
import {
  createEmailService,
  EXPIRED_SESSION_NOTICE,
  idempotencyKey,
  type OutboundEmail,
} from './EmailService';
import { renderEmail } from './layout';
import type { ProviderError } from './retry';
import { createTokenVault } from './tokenVault.service';

let alice: TestUser;
let bob: TestUser;
let entra: ReturnType<typeof fakeEntra>;
let waits: number[];

beforeEach(async () => {
  await resetDatabase();
  alice = await createUser('PHARMACY', { fullName: 'Alice' });
  bob = await createUser('PHARMACY', { fullName: 'Bob' });
  entra = fakeEntra();
  waits = [];
});

function build(
  options: {
    delegatedFailures?: ProviderError[];
    systemFailures?: ProviderError[];
    secondaryFailures?: ProviderError[];
    withSecondary?: boolean;
    delegatedEnabled?: boolean;
  } = {},
) {
  const delegated = scriptedProvider('GRAPH_API_DELEGATED', options.delegatedFailures);
  const app = scriptedProvider('GRAPH_API_APP', options.systemFailures);
  const smtp = scriptedProvider('SMTP_FALLBACK', options.secondaryFailures);
  const vault = createTokenVault({ adapter: entra.adapter });
  const service = createEmailService({
    system: options.withSecondary ? [app.provider, smtp.provider] : [app.provider],
    delegated: delegated.provider,
    vault,
    delegatedEnabled: options.delegatedEnabled ?? true,
    retry: {
      maxAttempts: 3,
      baseDelayMs: 10,
      maxDelayMs: 5000,
      random: () => 1,
      sleep: async (ms) => void waits.push(ms),
    },
  });
  return { service, delegated, app, smtp, vault };
}

function swapRequest(overrides: Partial<OutboundEmail> = {}): OutboundEmail {
  return {
    type: 'SWAP_REQUEST',
    to: bob.email,
    subject: 'Shift swap request from Alice',
    ...renderEmail({ preheader: 'p', heading: 'Shift swap request', paragraphs: ['Hi Bob,'] }),
    senderUserId: alice.id,
    idempotencyKey: idempotencyKey('request-1', 'SWAP_REQUEST', bob.id),
    ...overrides,
  };
}

const reminder = (
  key = idempotencyKey('assignment-1', '2026-10-28', 'SHIFT_REMINDER'),
): OutboundEmail => ({
  type: 'SHIFT_REMINDER',
  to: bob.email,
  subject: 'Upcoming shift tomorrow',
  html: '<p>Reminder</p>',
  text: 'Reminder',
  idempotencyKey: key,
});

const logs = () => prisma.emailNotificationLog.findMany({ orderBy: { createdAt: 'asc' } });
const connectAlice = (vault: ReturnType<typeof build>['vault']) =>
  vault.store(alice.id, { refreshToken: 'refresh-0', scope: 'offline_access Mail.Send User.Read' });

describe('Rule 1: peer-to-peer mail', () => {
  it("sends from the sender's own mailbox and audits it", async () => {
    const { service, delegated, app, vault } = build();
    await connectAlice(vault);

    const result = await service.send(swapRequest());
    expect(result).toMatchObject({ status: 'SENT', provider: 'GRAPH_API_DELEGATED' });
    expect(delegated.sent).toHaveLength(1);
    expect(delegated.sent[0]).toMatchObject({ to: bob.email, accessToken: 'access-1' });
    expect(delegated.sent[0]?.replyTo).toBeUndefined();
    expect(app.sent).toHaveLength(0);

    const [log] = await logs();
    expect(log).toMatchObject({
      notificationType: 'SWAP_REQUEST',
      senderUserId: alice.id,
      recipientEmail: bob.email,
      providerUsed: 'GRAPH_API_DELEGATED',
      deliveryStatus: 'SENT',
      attempts: 1,
      providerMessageId: 'GRAPH_API_DELEGATED-1',
      errorMessage: null,
    });
  });

  it('falls back to the system with Reply-To when the sender never connected', async () => {
    const { service, delegated, app } = build();
    const result = await service.send(swapRequest());
    expect(result).toMatchObject({ status: 'SENT', provider: 'GRAPH_API_APP' });
    expect(delegated.calls).toBe(0);
    expect(app.sent[0]?.replyTo).toEqual({ name: 'Alice', address: alice.email });
    expect(app.sent[0]?.text).toContain('sent by the system on behalf of Alice');
    expect((await logs())[0]).toMatchObject({
      providerUsed: 'GRAPH_API_APP',
      senderUserId: alice.id,
    });
  });

  it('only sets Reply-To, without a notice, while delegated mail is turned off', async () => {
    const { service, app } = build({ delegatedEnabled: false });
    await service.send(swapRequest());
    expect(app.sent[0]?.replyTo?.address).toBe(alice.email);
    expect(app.sent[0]?.text).not.toContain('on behalf of');
  });
});

describe('Rule 3: revoked tokens', () => {
  it('flags the token, falls back at once and adds the expired-session disclaimer', async () => {
    const { service, delegated, app, vault } = build();
    await connectAlice(vault);
    entra.revoke('refresh-0');

    const result = await service.send(swapRequest());
    expect(result).toMatchObject({ status: 'SENT', provider: 'GRAPH_API_APP' });
    expect(delegated.calls).toBe(0);

    const [mail] = app.sent;
    if (!mail) throw new Error('nothing sent');
    expect(mail.text.startsWith(EXPIRED_SESSION_NOTICE('Alice'))).toBe(true);
    expect(mail.html).toContain('due to an expired authorization session');
    expect(mail.html).not.toContain('<!--rx:notice-->');
    expect(mail.replyTo?.address).toBe(alice.email);

    const token = await prisma.userOAuthToken.findUniqueOrThrow({ where: { userId: alice.id } });
    expect(token.isRevoked).toBe(true);
    expect(token.revocationReason).toContain('AADSTS700082');
    expect(await vault.connection(alice.id)).toMatchObject({ reconnectRequired: true });
  });
});

describe('Rule 2: system notices', () => {
  it('never loads a user token for mail without a sender', async () => {
    const { service, app, vault } = build();
    await connectAlice(vault);
    await service.send(reminder());
    expect(entra.redeemed).toEqual([]);
    expect(app.sent).toHaveLength(1);
    expect((await logs())[0]).toMatchObject({ senderUserId: null, providerUsed: 'GRAPH_API_APP' });
  });
});

describe('backpressure and failover', () => {
  it('retries a throttled send after the Retry-After delay and counts the attempts', async () => {
    const { service, app } = build({ systemFailures: [throttled(1500)] });
    const result = await service.send(reminder());
    expect(result.status).toBe('SENT');
    expect(waits).toEqual([1500]);
    expect(app.calls).toBe(2);
    expect((await logs())[0]).toMatchObject({ deliveryStatus: 'SENT', attempts: 2 });
  });

  it('backs off exponentially without a Retry-After', async () => {
    const { service } = build({ systemFailures: [throttled(), throttled()] });
    await service.send(reminder());
    expect(waits).toEqual([10, 20]);
  });

  it('falls back to the system when the delegated send keeps failing', async () => {
    const { service, delegated, app, vault } = build({
      delegatedFailures: [throttled(), throttled(), throttled()],
    });
    await connectAlice(vault);
    const result = await service.send(swapRequest());
    expect(result).toMatchObject({ status: 'SENT', provider: 'GRAPH_API_APP' });
    expect(delegated.calls).toBe(3);
    expect(app.sent[0]?.replyTo?.address).toBe(alice.email);
    expect((await logs())[0]).toMatchObject({ providerUsed: 'GRAPH_API_APP', attempts: 4 });
  });

  it('falls back without retrying when the mailbox refuses the token', async () => {
    const { service, delegated, app, vault } = build({ delegatedFailures: [forbiddenMailbox()] });
    await connectAlice(vault);
    await service.send(swapRequest());
    expect(delegated.calls).toBe(1);
    expect(app.sent).toHaveLength(1);
    // A 403 from the mailbox is not a revoked grant: the token stays usable.
    expect((await vault.connection(alice.id)).connected).toBe(true);
  });

  it('uses the secondary SMTP provider when app-only Graph fails', async () => {
    const { service, app, smtp } = build({ withSecondary: true, systemFailures: [permanent()] });
    const result = await service.send(reminder());
    expect(result).toMatchObject({ status: 'SENT', provider: 'SMTP_FALLBACK' });
    expect(app.calls).toBe(1);
    expect(smtp.sent).toHaveLength(1);
  });

  it('marks the log FAILED with every provider error when nothing works', async () => {
    const { service } = build({
      withSecondary: true,
      systemFailures: [permanent('graph down')],
      secondaryFailures: [permanent('smtp down')],
    });
    const result = await service.send(reminder());
    expect(result.status).toBe('FAILED');
    const [log] = await logs();
    expect(log?.deliveryStatus).toBe('FAILED');
    expect(log?.errorMessage).toContain('GRAPH_API_APP: graph down');
    expect(log?.errorMessage).toContain('SMTP_FALLBACK: smtp down');
  });
});

describe('idempotency', () => {
  it('sends a message with the same key only once', async () => {
    const { service, app } = build();
    expect((await service.send(reminder())).status).toBe('SENT');
    expect((await service.send(reminder())).status).toBe('DUPLICATE');
    expect(app.sent).toHaveLength(1);
    expect(await prisma.emailNotificationLog.count()).toBe(1);
  });

  it('lets concurrent duplicates through exactly once', async () => {
    const { service, app } = build();
    const results = await Promise.all(Array.from({ length: 5 }, () => service.send(reminder())));
    expect(results.filter((r) => r.status === 'SENT')).toHaveLength(1);
    expect(app.sent).toHaveLength(1);
  });

  it('retries a FAILED message on the next run and keeps counting attempts', async () => {
    const failing = build({ systemFailures: [permanent()] });
    expect((await failing.service.send(reminder())).status).toBe('FAILED');

    const { service, app } = build();
    expect((await service.send(reminder())).status).toBe('SENT');
    expect(app.sent).toHaveLength(1);
    expect(await logs()).toMatchObject([
      { deliveryStatus: 'SENT', attempts: 2, errorMessage: null },
    ]);
  });

  it('reclaims a message left QUEUED by a crashed process', async () => {
    const { service, app } = build();
    const key = idempotencyKey('stale');
    await prisma.emailNotificationLog.create({
      data: {
        notificationType: 'SHIFT_REMINDER',
        recipientEmail: bob.email,
        subject: 's',
        providerUsed: 'GRAPH_API_APP',
        idempotencyKey: key,
        updatedAt: new Date(Date.now() - 3_600_000),
      },
    });
    expect((await service.send(reminder(key))).status).toBe('SENT');
    expect(app.sent).toHaveLength(1);
  });

  it('sends messages without a key every time', async () => {
    const { service, app } = build();
    await service.send({ ...reminder(), idempotencyKey: null });
    await service.send({ ...reminder(), idempotencyKey: null });
    expect(app.sent).toHaveLength(2);
  });

  it('builds the same key from the same parts', () => {
    const at = new Date('2026-10-28T01:00:00Z');
    expect(idempotencyKey('a', at, 'SHIFT_REMINDER')).toBe(
      idempotencyKey('a', at, 'SHIFT_REMINDER'),
    );
    expect(idempotencyKey('a', at, 'SHIFT_REMINDER')).not.toBe(
      idempotencyKey('b', at, 'SHIFT_REMINDER'),
    );
    expect(idempotencyKey('a')).toMatch(/^[0-9a-f]{64}$/);
  });
});
