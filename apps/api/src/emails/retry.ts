/**
 * Exponential backoff for mail providers. A provider throws ProviderError;
 * retryable errors (HTTP 429, 5xx, network) are retried with full-jitter
 * backoff, or after exactly the Retry-After the server asked for.
 */

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly options: {
      /** Worth trying the same provider again. */
      retryable: boolean;
      /** Server-requested wait (Retry-After), in milliseconds. */
      retryAfterMs?: number;
      /** HTTP status, when there was one. */
      status?: number;
      /** The credential was rejected (401/403): fall back without retrying. */
      authFailure?: boolean;
    },
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

/** Parse a Retry-After header: delta-seconds or an HTTP date. */
export function parseRetryAfter(
  value: string | null | undefined,
  now = Date.now(),
): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const at = Date.parse(trimmed);
  return Number.isNaN(at) ? undefined : Math.max(0, at - now);
}

export interface RetryPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

export interface RetryOutcome<T> {
  value?: T;
  error?: unknown;
  attempts: number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Run `fn` until it succeeds, throws a non-retryable error, runs out of
 * attempts, or asks (via Retry-After) for a longer wait than maxDelayMs. Never
 * throws: the outcome says which, and how many attempts were made.
 */
export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  policy: RetryPolicy,
): Promise<RetryOutcome<T>> {
  const sleep = policy.sleep ?? defaultSleep;
  const random = policy.random ?? Math.random;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return { value: await fn(attempt), attempts: attempt };
    } catch (error) {
      const retryable = error instanceof ProviderError && error.options.retryable;
      if (!retryable || attempt >= policy.maxAttempts) return { error, attempts: attempt };

      const requested = error.options.retryAfterMs;
      if (requested !== undefined && requested > policy.maxDelayMs) {
        return { error, attempts: attempt };
      }
      const backoff = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** (attempt - 1));
      await sleep(requested ?? Math.round(random() * backoff));
    }
  }
}
