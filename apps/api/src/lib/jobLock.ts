import { isMysql } from './db';
import { prisma } from './prisma';

/**
 * Run `fn` only if no other process (or request) is already running the job
 * `name`. Returns `{ ran: false }` when another run holds the lock, so callers
 * skip instead of piling up. Works on PostgreSQL and MySQL/MariaDB.
 *
 * The lock lives on one dedicated connection, held by an interactive
 * transaction that only takes the lock; `fn` itself uses the normal pool. The
 * lock is released on commit, and by the database if the process dies.
 */
export async function withJobLock<T>(
  name: string,
  fn: () => Promise<T>,
  maxMs = 10 * 60_000,
): Promise<{ ran: true; value: T } | { ran: false }> {
  const key = `rx:job:${name}`;
  return prisma.$transaction(
    async (tx) => {
      if (isMysql) {
        const rows = await tx.$queryRaw<{ got: bigint | number | null }[]>`
          SELECT GET_LOCK(${key}, 0) AS got`;
        if (Number(rows[0]?.got) !== 1) return { ran: false } as const;
        try {
          return { ran: true, value: await fn() } as const;
        } finally {
          await tx.$queryRaw`SELECT RELEASE_LOCK(${key})`;
        }
      }
      const rows = await tx.$queryRaw<{ got: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtext(${key})) AS got`;
      if (!rows[0]?.got) return { ran: false } as const;
      return { ran: true, value: await fn() } as const;
    },
    { maxWait: 5_000, timeout: maxMs },
  );
}
