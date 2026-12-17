/* eslint-disable @typescript-eslint/no-non-null-assertion -- one-off CLI; indexes are bounded by the loops above them */
/**
 * One-off data migration: PostgreSQL (source, read-only) to MariaDB (target).
 * See docs/pg-to-mysql-migration.md for the runbook.
 *
 *   --dry-run   read PostgreSQL only: preflight checks, counts, checksums
 *   --load      preflight, then load MariaDB in ONE transaction, verify inside it,
 *               and commit only if everything matches
 *   --emit-sql  write an importable .sql file (schema, data, triggers) instead of connecting to
 *               MariaDB: --out <file> [--data-only] [--no-prisma-history]
 *   --verify    compare an already-loaded MariaDB with PostgreSQL (read-only)
 *   --truncate  with --load: delete the eight app tables in the target first
 *   --confirm-target <db>  required with --load; must equal the target database name
 *   --report <file>        where to write the JSON report (default ./migration-report-*.json)
 *
 * Connections come from the environment (or an untracked .env.migrate):
 *   PG_SOURCE_URL        postgresql://user:pass@host:5432/db?schema=public
 *   MYSQL_TARGET_URL     mysql://user:pass@host:3306/rx_shift_mgr   (--load / --verify)
 *   TOKEN_ENCRYPTION_KEY_HEX   optional: also proves every stored token decrypts
 * Connection strings and row contents are never printed or written to the report.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { config as loadEnv } from 'dotenv';
import mariadb, { type Connection } from 'mariadb';
import pg from 'pg';
import { invariantChecks } from './checks';
import {
  accentFoldedKey,
  canDecryptToken,
  canonicalFromMy,
  canonicalFromPg,
  checkSourceValue,
  collationKey,
  rowHash,
  TableDigest,
  targetDatabaseName,
  toMyParam,
} from './convert';
import { insertStatements, prismaHistorySql, splitMigration, wrapTriggers } from './emitSql';
import { TABLES, type Col, type TableSpec } from './spec';

loadEnv({ path: '.env.migrate', quiet: true });
loadEnv({ path: '../../.env.migrate', quiet: true });

const PAGE = 1000;
const INSERT_BATCH = 200;

interface TableReport {
  count: number;
  checksum: string;
}
interface Report {
  mode: string;
  startedAt: string;
  sourceVersion?: string;
  targetVersion?: string;
  source: Record<string, TableReport>;
  target: Record<string, TableReport>;
  errors: string[];
  warnings: string[];
  invariantViolations: Record<string, Record<string, unknown>[]>;
}

const report: Report = {
  mode: '',
  startedAt: new Date().toISOString(),
  source: {},
  target: {},
  errors: [],
  warnings: [],
  invariantViolations: {},
};

type PgRow = Record<string, unknown>;
type MyRow = Record<string, unknown>;

const qPg = (n: string): string => `"${n.replaceAll('"', '""')}"`;
const qMy = (n: string): string => `\`${n.replaceAll('`', '``')}\``;

function selectList(t: TableSpec): string {
  // jsonb as text keeps JSON null distinct from SQL NULL.
  return t.cols
    .map((c) => (c.kind === 'json' ? `${qPg(c.name)}::text AS ${qPg(c.name)}` : qPg(c.name)))
    .join(', ');
}

function parseArgs(argv: string[]) {
  const has = (f: string): boolean => argv.includes(f);
  const val = (f: string): string | undefined => {
    const i = argv.indexOf(f);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const modes = ['--dry-run', '--load', '--verify', '--emit-sql'].filter(has);
  if (modes.length !== 1) throw new Error('Choose exactly one of --dry-run, --load, --verify');
  return {
    mode: modes[0]!.slice(2),
    truncate: has('--truncate'),
    confirmTarget: val('--confirm-target'),
    reportPath: val('--report'),
    out: val('--out'),
    dataOnly: has('--data-only'),
    noPrismaHistory: has('--no-prisma-history'),
  };
}

// ---------------------------------------------------------------- connections

async function connectPg(): Promise<pg.Client> {
  const raw = process.env.PG_SOURCE_URL;
  if (!raw) throw new Error('Set PG_SOURCE_URL');
  const url = new URL(raw);
  const schema = url.searchParams.get('schema') ?? 'public';
  url.searchParams.delete('schema');
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(schema)) throw new Error('Unsupported schema name');
  const client = new pg.Client({ connectionString: url.toString() });
  await client.connect();
  // One snapshot for every table, and the session cannot write.
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await client.query(`SET LOCAL search_path TO ${qPg(schema)}`);
  const v = await client.query<{ v: string }>("SELECT current_setting('server_version') AS v");
  report.sourceVersion = `PostgreSQL ${v.rows[0]?.v ?? '?'}`;
  return client;
}

async function connectMy(): Promise<{ conn: Connection; database: string }> {
  const raw = process.env.MYSQL_TARGET_URL;
  if (!raw) throw new Error('Set MYSQL_TARGET_URL');
  const database = targetDatabaseName(raw);
  const u = new URL(raw.replace(/^mariadb:/i, 'mysql:'));
  if (decodeURIComponent(u.username) === 'root') {
    report.warnings.push('Connected as root; a user limited to the app databases is safer.');
  }
  const conn = await mariadb.createConnection({
    host: u.hostname,
    port: u.port ? Number(u.port) : 3306,
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database,
    charset: 'utf8mb4',
    collation: 'UTF8MB4_UNICODE_CI',
    timezone: 'Z',
    dateStrings: true,
    bigIntAsNumber: true,
    insertIdAsNumber: true,
  });
  await conn.query(
    "SET SESSION time_zone = '+00:00', sql_mode = 'STRICT_ALL_TABLES,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'",
  );
  const [row] = (await conn.query('SELECT VERSION() AS v, DATABASE() AS d')) as {
    v: string;
    d: string;
  }[];
  if (row?.d !== database) throw new Error('Connected to an unexpected database');
  report.targetVersion = `MariaDB/MySQL ${row.v}`;
  return { conn, database };
}

// ------------------------------------------------------------------- scanning

async function* pgRows(client: pg.Client, t: TableSpec): AsyncGenerator<PgRow> {
  let last: string | null = null;
  for (;;) {
    const res: pg.QueryResult<PgRow> = await client.query<PgRow>(
      `SELECT ${selectList(t)} FROM ${qPg(t.name)} ${last === null ? '' : `WHERE ${qPg('id')} > $1`} ORDER BY ${qPg('id')} LIMIT ${PAGE}`,
      last === null ? [] : [last],
    );
    for (const row of res.rows) yield row;
    if (res.rows.length < PAGE) return;
    last = String(res.rows[res.rows.length - 1]!.id);
  }
}

// JSON is cast to text: the driver would otherwise parse it, turning JSON null into SQL NULL.
async function* myRows(conn: Connection, t: TableSpec): AsyncGenerator<MyRow> {
  let last: string | null = null;
  for (;;) {
    const rows = (await conn.query(
      `SELECT ${t.cols.map((c) => (c.kind === 'json' ? `CAST(${qMy(c.name)} AS CHAR) AS ${qMy(c.name)}` : qMy(c.name))).join(', ')} FROM ${qMy(t.name)} ${last === null ? '' : `WHERE ${qMy('id')} > ?`} ORDER BY ${qMy('id')} LIMIT ${PAGE}`,
      last === null ? [] : [last],
    )) as MyRow[];
    for (const row of rows) yield row;
    if (rows.length < PAGE) return;
    last = String(rows[rows.length - 1]!.id);
  }
}

function canonicalRow(cols: readonly Col[], row: PgRow | MyRow, from: 'pg' | 'my') {
  return cols.map((c) =>
    from === 'pg' ? canonicalFromPg(c, row[c.name]) : canonicalFromMy(c, row[c.name]),
  );
}

/** Scan the source: digests, per-value problems, collation clashes, token decrypt check. */
async function scanSource(client: pg.Client): Promise<void> {
  const keyHex = process.env.TOKEN_ENCRYPTION_KEY_HEX;
  if (!keyHex) {
    report.warnings.push('TOKEN_ENCRYPTION_KEY_HEX not set: token decryption was not checked.');
  }
  const uniqueCI: Record<string, { table: string; col: string }> = {
    'User.email': { table: 'User', col: 'email' },
    'User.azureAdObjectId': { table: 'User', col: 'azureAdObjectId' },
    'ShiftTag.name': { table: 'ShiftTag', col: 'name' },
  };
  const seen: Record<string, Map<string, number>> = {};
  const seenFolded: Record<string, Map<string, number>> = {};
  for (const k of Object.keys(uniqueCI)) {
    seen[k] = new Map();
    seenFolded[k] = new Map();
  }

  for (const t of TABLES) {
    const digest = new TableDigest();
    const problems = new Map<string, number>();
    let tokenFailures = 0;
    for await (const row of pgRows(client, t)) {
      for (const c of t.cols) {
        for (const p of checkSourceValue(c, row[c.name])) {
          problems.set(`${t.name}.${p}`, (problems.get(`${t.name}.${p}`) ?? 0) + 1);
        }
      }
      for (const [k, { table, col }] of Object.entries(uniqueCI)) {
        const v = table === t.name ? row[col] : null;
        if (typeof v === 'string') {
          const key = collationKey(v);
          seen[k]!.set(key, (seen[k]!.get(key) ?? 0) + 1);
          const folded = accentFoldedKey(v);
          seenFolded[k]!.set(folded, (seenFolded[k]!.get(folded) ?? 0) + 1);
        }
      }
      if (t.name === 'UserOAuthToken' && keyHex) {
        const ok = canDecryptToken(keyHex, {
          userId: String(row.userId),
          encryptedRefreshToken: String(row.encryptedRefreshToken),
          iv: String(row.iv),
          authTag: String(row.authTag),
        });
        if (!ok) tokenFailures += 1;
      }
      digest.add(rowHash(canonicalRow(t.cols, row, 'pg')));
    }
    report.source[t.name] = { count: digest.count, checksum: digest.checksum };
    for (const [p, n] of problems) report.errors.push(`${p} (${n} row${n === 1 ? '' : 's'})`);
    if (tokenFailures > 0) {
      report.errors.push(
        `UserOAuthToken: ${tokenFailures} token(s) do not decrypt with TOKEN_ENCRYPTION_KEY_HEX`,
      );
    }
  }

  for (const k of Object.keys(uniqueCI)) {
    const clashes = [...seen[k]!.values()].filter((n) => n > 1).length;
    if (clashes > 0) {
      report.errors.push(`${k}: ${clashes} value(s) collide case-insensitively in MariaDB`);
    }
    const folded = [...seenFolded[k]!.values()].filter((n) => n > 1).length;
    if (folded > clashes) {
      report.warnings.push(
        `${k}: ${folded - clashes} value(s) may collide when accents are ignored`,
      );
    }
  }
}

async function runInvariants(
  dialect: 'postgres' | 'mysql',
  query: (sql: string) => Promise<Record<string, unknown>[]>,
  label: string,
): Promise<void> {
  for (const check of invariantChecks(dialect)) {
    const rows = await query(check.sql);
    if (rows.length > 0) {
      report.invariantViolations[`${label}: ${check.name}`] = rows;
      report.errors.push(`${label}: ${check.name} (${rows.length}${rows.length >= 20 ? '+' : ''})`);
    }
  }
}

// ----------------------------------------------------------------------- load

async function loadTarget(client: pg.Client, conn: Connection, truncate: boolean) {
  for (const t of [...TABLES].reverse()) {
    const counted = (await conn.query(`SELECT COUNT(*) AS n FROM ${qMy(t.name)}`)) as {
      n: number;
    }[];
    const n = counted[0]?.n ?? 0;
    if (n > 0 && !truncate) {
      throw new Error(`Target table ${t.name} already has rows; use --truncate to replace them`);
    }
    if (n > 0) await conn.query(`DELETE FROM ${qMy(t.name)}`);
  }
  for (const t of TABLES) {
    const colList = t.cols.map((c) => qMy(c.name)).join(', ');
    const one = `(${t.cols.map(() => '?').join(', ')})`;
    let batch: (string | number | null)[][] = [];
    const flush = async (): Promise<void> => {
      if (batch.length === 0) return;
      await conn.query(
        `INSERT INTO ${qMy(t.name)} (${colList}) VALUES ${batch.map(() => one).join(', ')}`,
        batch.flat(),
      );
      batch = [];
    };
    for await (const row of pgRows(client, t)) {
      batch.push(t.cols.map((c) => toMyParam(c, row[c.name])));
      if (batch.length >= INSERT_BATCH) await flush();
    }
    await flush();
    console.log(`loaded ${t.name}`);
  }
}

async function scanTarget(conn: Connection): Promise<void> {
  const keyHex = process.env.TOKEN_ENCRYPTION_KEY_HEX;
  for (const t of TABLES) {
    const digest = new TableDigest();
    let tokenFailures = 0;
    for await (const row of myRows(conn, t)) {
      digest.add(rowHash(canonicalRow(t.cols, row, 'my')));
      if (t.name === 'UserOAuthToken' && keyHex) {
        const ok = canDecryptToken(keyHex, {
          userId: String(row.userId),
          encryptedRefreshToken: String(row.encryptedRefreshToken),
          iv: String(row.iv),
          authTag: String(row.authTag),
        });
        if (!ok) tokenFailures += 1;
      }
    }
    report.target[t.name] = { count: digest.count, checksum: digest.checksum };
    if (tokenFailures > 0) {
      report.errors.push(`target UserOAuthToken: ${tokenFailures} token(s) do not decrypt`);
    }
  }
}

function compareDigests(): void {
  for (const t of TABLES) {
    const a = report.source[t.name];
    const b = report.target[t.name];
    if (!a || !b) continue;
    if (a.count !== b.count) {
      report.errors.push(`${t.name}: row count differs (source ${a.count}, target ${b.count})`);
    } else if (a.checksum !== b.checksum) {
      report.errors.push(`${t.name}: content checksum differs (same row count)`);
    }
  }
}

// ------------------------------------------------------------------ emit-sql

async function emitSql(
  client: pg.Client,
  out: string,
  opts: { dataOnly: boolean; noPrismaHistory: boolean },
): Promise<void> {
  const migrationName = '20261217000000_init';
  const migrationPath = new URL(
    `../../prisma/mysql/migrations/${migrationName}/migration.sql`,
    import.meta.url,
  );
  const migration = readFileSync(migrationPath, 'utf8');
  const { schema, rules } = splitMigration(migration);
  const parts: string[] = [
    '-- RX Shift Manager: MariaDB import generated from a PostgreSQL snapshot.',
    `-- Generated ${new Date().toISOString()}. Import into an EMPTY utf8mb4 database.`,
    '-- Order: tables and keys, data, then CHECK constraints and triggers (so the rules',
    '-- are applied to the imported rows, and historical swap requests are not rejected).',
    '',
    'SET NAMES utf8mb4;',
    "SET time_zone = '+00:00';",
    '',
  ];
  if (!opts.dataOnly) parts.push(schema, '');
  parts.push('-- Data', 'START TRANSACTION;');
  for (const t of TABLES) {
    const rows: (string | number | null)[][] = [];
    for await (const row of pgRows(client, t))
      rows.push(t.cols.map((c) => toMyParam(c, row[c.name])));
    if (rows.length > 0)
      parts.push(`-- ${t.name}: ${rows.length} rows`, ...insertStatements(t, rows));
  }
  parts.push('COMMIT;', '');
  if (!opts.dataOnly) {
    parts.push(wrapTriggers(rules), '');
    if (!opts.noPrismaHistory) {
      parts.push(
        '-- Prisma migration history, so `prisma migrate deploy` treats the baseline as applied.',
        prismaHistorySql(
          migrationName,
          migration,
          randomUUID(),
          new Date().toISOString().replace('T', ' ').replace('Z', ''),
        ),
        '',
      );
    }
  }
  writeFileSync(out, parts.join('\n'), 'utf8');
  console.log(`Wrote ${out}`);
}

// ----------------------------------------------------------------------- main

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  report.mode = args.mode;

  const pgClient = await connectPg();
  const pgQuery = async (sql: string): Promise<Record<string, unknown>[]> =>
    (await pgClient.query(sql)).rows as Record<string, unknown>[];

  try {
    console.log('Scanning PostgreSQL (read-only snapshot)...');
    await scanSource(pgClient);
    await runInvariants('postgres', pgQuery, 'source');

    if (args.mode === 'dry-run') {
      // nothing else to do
    } else if (args.mode === 'emit-sql') {
      if (!args.out) throw new Error('Pass --out <file>');
      if (report.errors.length === 0) await emitSql(pgClient, args.out, args);
      else console.log('Preflight found errors; no file was written.');
    } else if (args.mode === 'verify') {
      const { conn } = await connectMy();
      try {
        await scanTarget(conn);
        await runInvariants(
          'mysql',
          async (s) => (await conn.query(s)) as Record<string, unknown>[],
          'target',
        );
        compareDigests();
      } finally {
        await conn.end();
      }
    } else if (report.errors.length === 0) {
      const { conn, database } = await connectMy();
      try {
        if (args.confirmTarget !== database) {
          throw new Error(`Pass --confirm-target ${database} to confirm the target database`);
        }
        await conn.beginTransaction();
        try {
          await loadTarget(pgClient, conn, args.truncate);
          // Verify before commit: this connection sees its own uncommitted rows.
          await scanTarget(conn);
          await runInvariants(
            'mysql',
            async (s) => (await conn.query(s)) as Record<string, unknown>[],
            'target',
          );
          compareDigests();
          if (report.errors.length > 0) throw new Error('Verification failed; rolling back');
          await conn.commit();
          console.log('Committed.');
        } catch (err) {
          await conn.rollback();
          if (!report.errors.length) report.errors.push((err as Error).message);
          throw err;
        }
      } finally {
        await conn.end();
      }
    } else {
      console.log('Preflight found errors; nothing was written.');
    }
  } finally {
    await pgClient.query('ROLLBACK');
    await pgClient.end();
  }
}

main()
  .catch((err: unknown) => {
    // Driver errors can echo SQL parameters, so print only the message's first line.
    report.errors.push(`Aborted: ${String((err as Error).message).split('\n')[0]}`);
  })
  .finally(() => {
    const path =
      parseSafe('--report') ??
      `migration-report-${report.mode || 'run'}-${report.startedAt.replace(/[:.]/g, '-')}.json`;
    writeFileSync(path, JSON.stringify(report, null, 2));
    console.log(
      `\nSource: ${report.sourceVersion ?? '-'}   Target: ${report.targetVersion ?? '-'}`,
    );
    for (const t of TABLES) {
      const s = report.source[t.name];
      const d = report.target[t.name];
      console.log(
        `${t.name.padEnd(22)} source ${String(s?.count ?? '-').padStart(7)}  target ${String(d?.count ?? '-').padStart(7)}`,
      );
    }
    for (const w of report.warnings) console.log(`WARNING: ${w}`);
    for (const e of report.errors) console.log(`ERROR: ${e}`);
    console.log(`Report written to ${path}`);
    console.log(report.errors.length === 0 ? 'RESULT: OK' : 'RESULT: FAILED');
    process.exitCode = report.errors.length === 0 ? 0 : 1;
  });

function parseSafe(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
