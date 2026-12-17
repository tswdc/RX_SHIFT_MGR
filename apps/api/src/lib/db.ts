/**
 * Database-engine switch. The API runs on PostgreSQL (default) or MySQL /
 * MariaDB; the engine follows the DATABASE_URL scheme. Everything engine
 * specific (identifier quoting, row locks, advisory locks, error codes,
 * case-insensitive matching) lives here so the modules stay engine-neutral.
 */
import { Prisma } from '../generated/prisma/client';

export const sql = Prisma.sql;

export type DbProvider = 'postgresql' | 'mysql';

export function providerFromUrl(url: string): DbProvider {
  return /^(mysql|mariadb):\/\//i.test(url) ? 'mysql' : 'postgresql';
}

export const dbProvider: DbProvider = providerFromUrl(process.env.DATABASE_URL ?? '');
export const isMysql = dbProvider === 'mysql';

/**
 * Spread into a string filter for case-insensitive matching:
 * `{ equals: x, ...insensitive }`. PostgreSQL needs `mode: 'insensitive'`;
 * MySQL's utf8mb4_unicode_ci collation is already case-insensitive (and its
 * client has no `mode` option).
 */
export const insensitive: { mode?: 'insensitive' } = isMysql ? {} : { mode: 'insensitive' };

/** Quote an identifier for the active engine. */
export const ident = (name: string): Prisma.Sql =>
  Prisma.raw(isMysql ? `\`${name.replaceAll('`', '``')}\`` : `"${name.replaceAll('"', '""')}"`);

/** Structural so the same helpers accept either generated client's transaction. */
export interface RawClient {
  $queryRaw<T = unknown>(
    query: TemplateStringsArray | Prisma.Sql,
    ...values: unknown[]
  ): Promise<T>;
  $executeRaw(query: TemplateStringsArray | Prisma.Sql, ...values: unknown[]): Promise<number>;
}

/**
 * `SELECT id ... FOR UPDATE` on the given ids, in id order (deadlock-free).
 * Returns the locked ids.
 */
export async function lockRowsById(
  tx: RawClient,
  table: string,
  ids: readonly string[],
): Promise<string[]> {
  const sorted = [...new Set(ids)].sort();
  if (sorted.length === 0) return [];
  const rows = await tx.$queryRaw<{ id: string }[]>(
    Prisma.sql`SELECT ${ident('id')} FROM ${ident(table)} WHERE ${ident('id')} IN (${Prisma.join(sorted)}) ORDER BY ${ident('id')} FOR UPDATE`,
  );
  return rows.map((r) => r.id);
}

/**
 * Serialise a critical section across processes for the life of the current
 * transaction. PostgreSQL releases the lock at commit/rollback. MySQL has no
 * transaction-scoped advisory lock, so a named lock is taken and the returned
 * function must be called (in `finally`) to release it; it is also released if
 * the connection drops.
 */
export async function acquireTxAdvisoryLock(
  tx: RawClient,
  key: string,
): Promise<() => Promise<void>> {
  if (!isMysql) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
    return async () => {};
  }
  const rows = await tx.$queryRaw<
    { got: bigint | number | null }[]
  >`SELECT GET_LOCK(${key}, 30) AS got`;
  if (Number(rows[0]?.got) !== 1) throw new Error(`Could not acquire advisory lock "${key}"`);
  return async () => {
    await tx.$queryRaw`SELECT RELEASE_LOCK(${key})`;
  };
}

interface DriverCause {
  originalCode?: string;
  originalMessage?: string;
  code?: number | string;
  message?: string;
  kind?: string;
}

/** Structural check that works for errors thrown by either generated client. */
export function isKnownRequestError(err: unknown): err is Prisma.PrismaClientKnownRequestError {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError ||
    (typeof err === 'object' &&
      err !== null &&
      (err as { name?: string }).name === 'PrismaClientKnownRequestError' &&
      typeof (err as { code?: unknown }).code === 'string')
  );
}

export function driverCause(error: Prisma.PrismaClientKnownRequestError): DriverCause | undefined {
  const meta = error.meta as { driverAdapterError?: { cause?: DriverCause } } | undefined;
  return meta?.driverAdapterError?.cause;
}

/**
 * True when the database rejected a write because of a CHECK constraint or one
 * of the business-rule triggers (PostgreSQL SQLSTATE 23514; MySQL error 3819,
 * or 4025 on MariaDB).
 */
export function isRuleViolation(cause: DriverCause | undefined): boolean {
  if (!cause) return false;
  if (cause.originalCode === '23514') return true;
  const code = Number(cause.code ?? cause.originalCode);
  return code === 3819 || code === 4025;
}

export function causeMessage(cause: DriverCause | undefined): string | undefined {
  return cause?.originalMessage ?? cause?.message;
}
