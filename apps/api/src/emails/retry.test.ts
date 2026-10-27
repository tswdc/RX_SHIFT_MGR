import { describe, expect, it } from 'vitest';
import { parseRetryAfter, ProviderError, withRetry } from './retry';

const retryable = (retryAfterMs?: number) =>
  new ProviderError('throttled', { retryable: true, retryAfterMs });

function recorder() {
  const waits: number[] = [];
  return { waits, sleep: async (ms: number) => void waits.push(ms) };
}

describe('parseRetryAfter', () => {
  it('reads delta-seconds and HTTP dates', () => {
    const now = Date.parse('2026-10-27T05:00:00Z');
    expect(parseRetryAfter('7', now)).toBe(7000);
    expect(parseRetryAfter(' 0 ', now)).toBe(0);
    expect(parseRetryAfter('Tue, 27 Oct 2026 05:00:30 GMT', now)).toBe(30_000);
    expect(parseRetryAfter('Tue, 27 Oct 2026 04:00:00 GMT', now)).toBe(0);
  });

  it('ignores missing or garbage values', () => {
    expect(parseRetryAfter(null)).toBeUndefined();
    expect(parseRetryAfter('')).toBeUndefined();
    expect(parseRetryAfter('soon')).toBeUndefined();
  });
});

describe('withRetry', () => {
  const policy = { maxAttempts: 4, baseDelayMs: 100, maxDelayMs: 1000, random: () => 1 };

  it('returns the first success and its attempt count', async () => {
    const { waits, sleep } = recorder();
    let calls = 0;
    const outcome = await withRetry(
      async () => {
        calls += 1;
        if (calls < 3) throw retryable();
        return 'ok';
      },
      { ...policy, sleep },
    );
    expect(outcome).toEqual({ value: 'ok', attempts: 3 });
    // Exponential: 100, 200 (full jitter with random() = 1).
    expect(waits).toEqual([100, 200]);
  });

  it('waits exactly as long as Retry-After asks', async () => {
    const { waits, sleep } = recorder();
    let calls = 0;
    await withRetry(
      async () => {
        calls += 1;
        if (calls === 1) throw retryable(750);
        return 'ok';
      },
      { ...policy, sleep },
    );
    expect(waits).toEqual([750]);
  });

  it('caps backoff at maxDelayMs and stops after maxAttempts', async () => {
    const { waits, sleep } = recorder();
    const outcome = await withRetry(
      async () => {
        throw retryable();
      },
      { ...policy, baseDelayMs: 600, sleep },
    );
    expect(outcome.attempts).toBe(4);
    expect(outcome.error).toBeInstanceOf(ProviderError);
    expect(waits).toEqual([600, 1000, 1000]);
  });

  it('gives up at once when Retry-After is longer than allowed', async () => {
    const { waits, sleep } = recorder();
    const outcome = await withRetry(
      async () => {
        throw retryable(60_000);
      },
      { ...policy, sleep },
    );
    expect(outcome.attempts).toBe(1);
    expect(waits).toEqual([]);
  });

  it('does not retry non-retryable errors', async () => {
    const { waits, sleep } = recorder();
    const outcome = await withRetry(
      async () => {
        throw new ProviderError('bad recipient', { retryable: false });
      },
      { ...policy, sleep },
    );
    expect(outcome.attempts).toBe(1);
    expect(waits).toEqual([]);
    const plain = await withRetry(
      async () => {
        throw new Error('bug');
      },
      { ...policy, sleep },
    );
    expect(plain.attempts).toBe(1);
  });
});
