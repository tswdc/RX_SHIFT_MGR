/**
 * Pure value conversion, canonical forms and digests for the PostgreSQL to
 * MariaDB migration. No I/O here, so it is unit-tested without a database.
 */
import { createDecipheriv, createHash } from 'node:crypto';
import { ALLOWED_TARGET_DATABASES, type Col } from './spec';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Sorted-key JSON so key order never matters when comparing jsonb with MariaDB JSON text. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

/** `2026-12-17T02:33:05.123Z` from a PostgreSQL timestamptz (a JS Date). */
export function pgTsToIso(value: Date): string {
  if (Number.isNaN(value.getTime())) throw new Error('Invalid timestamp');
  return value.toISOString();
}

/** `2026-12-17T02:33:05.123Z` from a MariaDB DATETIME(3) string (already UTC). */
export function myDateTimeToIso(value: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?$/.exec(value);
  if (!m) throw new Error('Unrecognised DATETIME value');
  const ms = (m[3] ?? '').padEnd(3, '0').slice(0, 3);
  return `${m[1]}T${m[2]}.${ms}Z`;
}

/** MariaDB insert form of an instant: `YYYY-MM-DD HH:MM:SS.mmm`, UTC. */
export function isoToMyDateTime(iso: string): string {
  return iso.replace('T', ' ').replace('Z', '');
}

/**
 * Canonical string for one source value (as returned by `pg`; jsonb columns are
 * selected as text so JSON null and SQL NULL stay distinct). Null stays null.
 */
export function canonicalFromPg(col: Col, value: unknown): string | null {
  if (value === null || value === undefined) return null;
  switch (col.kind) {
    case 'ts':
      return pgTsToIso(value as Date);
    case 'bool':
      return value ? '1' : '0';
    case 'int':
      return String(value);
    case 'json':
      return canonicalJson(JSON.parse(String(value)));
    case 'uuid':
      return String(value).toLowerCase();
    default:
      return String(value);
  }
}

/** Canonical string for one target value (as returned by `mariadb` with dateStrings). */
export function canonicalFromMy(col: Col, value: unknown): string | null {
  if (value === null || value === undefined) return null;
  switch (col.kind) {
    case 'ts':
      return myDateTimeToIso(String(value));
    case 'bool':
      return Number(value) ? '1' : '0';
    case 'int':
      return String(value);
    case 'json':
      return canonicalJson(typeof value === 'string' ? JSON.parse(value) : value);
    case 'uuid':
      return String(value).toLowerCase();
    default:
      return String(value);
  }
}

/** The value to bind in an INSERT into MariaDB. */
export function toMyParam(col: Col, value: unknown): string | number | null {
  if (value === null || value === undefined) return null;
  switch (col.kind) {
    case 'ts':
      return isoToMyDateTime(pgTsToIso(value as Date));
    case 'bool':
      return value ? 1 : 0;
    case 'int':
      return Number(value);
    case 'json':
      // Re-serialise so the stored text is valid JSON; the SQL NULL case is handled above.
      return JSON.stringify(JSON.parse(String(value)));
    case 'uuid':
      return String(value).toLowerCase();
    default:
      return String(value);
  }
}

/**
 * Problems that would make MariaDB reject or alter a value. Returns messages
 * that name the column but never include the value itself.
 */
export function checkSourceValue(col: Col, value: unknown): string[] {
  if (value === null || value === undefined) {
    return col.nullable ? [] : [`${col.name}: NULL in a NOT NULL column`];
  }
  const problems: string[] = [];
  const str = typeof value === 'string' ? value : undefined;
  if (col.kind === 'ts') {
    const year = (value as Date).getUTCFullYear();
    if (year < 1000 || year > 9999)
      problems.push(`${col.name}: year ${year} outside DATETIME range`);
  }
  if (col.kind === 'uuid' && str !== undefined && !UUID_RE.test(str.toLowerCase())) {
    problems.push(`${col.name}: not a UUID`);
  }
  if (col.kind === 'enum' && str !== undefined && !col.values?.includes(str)) {
    problems.push(`${col.name}: label not in the MariaDB ENUM`);
  }
  if (col.kind === 'text' && str !== undefined) {
    if (str.includes('\u0000')) problems.push(`${col.name}: contains a NUL character`);
    if (col.maxChars !== undefined) {
      const len = [...str].length;
      if (len > col.maxChars) problems.push(`${col.name}: ${len} chars exceeds ${col.maxChars}`);
    }
    if (col.maxBytes !== undefined) {
      const bytes = Buffer.byteLength(str, 'utf8');
      if (bytes > col.maxBytes)
        problems.push(`${col.name}: ${bytes} bytes exceeds ${col.maxBytes}`);
    }
  }
  return problems;
}

export function rowHash(canonical: readonly (string | null)[]): string {
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

const MOD = 1n << 256n;

/** Order-independent table digest: row count plus the sum of row hashes mod 2^256. */
export class TableDigest {
  count = 0;
  private sum = 0n;

  add(hash: string): void {
    this.count += 1;
    this.sum = (this.sum + BigInt(`0x${hash}`)) % MOD;
  }

  get checksum(): string {
    return this.sum.toString(16).padStart(64, '0');
  }
}

/**
 * Keys that collide under MariaDB's utf8mb4_unicode_ci (case-insensitive,
 * trailing-space-insensitive) but not under PostgreSQL's byte comparison.
 * Accent folding is only applied to Latin combining marks (U+0300 to U+036F), so
 * Thai tone marks are not flagged by mistake. This is best effort: the rehearsal
 * is the real test of the collation.
 */
export function collationKey(value: string): string {
  return value.trimEnd().toLowerCase();
}
export function accentFoldedKey(value: string): string {
  return collationKey(value.normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
}

/** Database name from a MariaDB URL, or throws if it is not on the allow-list. */
export function targetDatabaseName(url: string, allowed = ALLOWED_TARGET_DATABASES): string {
  const parsed = new URL(url.replace(/^mariadb:/i, 'mysql:'));
  const name = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!name) throw new Error('The MariaDB URL must name a database');
  if (!allowed.includes(name)) {
    throw new Error(
      `Refusing to write to database "${name}". Allowed targets: ${allowed.join(', ')}`,
    );
  }
  return name;
}

/**
 * True when the refresh-token envelope decrypts with the given key and the
 * user-bound context. Never returns or logs the plaintext.
 */
export function canDecryptToken(
  keyHex: string,
  row: { userId: string; encryptedRefreshToken: string; iv: string; authTag: string },
): boolean {
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      Buffer.from(keyHex, 'hex'),
      Buffer.from(row.iv, 'hex'),
      { authTagLength: 16 },
    );
    decipher.setAAD(Buffer.from(`UserOAuthToken.refreshToken:${row.userId}`, 'utf8'));
    decipher.setAuthTag(Buffer.from(row.authTag, 'hex'));
    decipher.update(Buffer.from(row.encryptedRefreshToken, 'base64'));
    decipher.final();
    return true;
  } catch {
    return false;
  }
}
