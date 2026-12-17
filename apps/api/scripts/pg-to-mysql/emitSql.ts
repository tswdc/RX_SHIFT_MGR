/**
 * Builds an importable MariaDB .sql file (for phpMyAdmin or the mysql client)
 * from converted rows. Pure functions; no I/O.
 */
import { createHash } from 'node:crypto';
import type { TableSpec } from './spec';

const q = (n: string): string => `\`${n.replaceAll('`', '``')}\``;

/**
 * SQL literal for one value. Plain printable ASCII is quoted; anything else
 * (Thai, emoji, control characters, quotes, backslashes) is sent as a hex
 * literal in utf8mb4, so the import cannot be corrupted by the importer's
 * file-charset or escaping settings.
 */
export function sqlLiteral(value: string | number | null): string {
  if (value === null) return 'NULL';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Non-finite number');
    return String(value);
  }
  if (/^[\x20-\x7e]*$/.test(value) && !/['\\]/.test(value)) return `'${value}'`;
  if (value.length === 0) return "''";
  return `_utf8mb4 0x${Buffer.from(value, 'utf8').toString('hex')}`;
}

export function insertStatements(
  table: TableSpec,
  rows: readonly (readonly (string | number | null)[])[],
  batchSize = 100,
): string[] {
  const cols = table.cols.map((c) => q(c.name)).join(', ');
  const out: string[] = [];
  for (let i = 0; i < rows.length; i += batchSize) {
    const values = rows
      .slice(i, i + batchSize)
      .map((r) => `(${r.map(sqlLiteral).join(', ')})`)
      .join(',\n  ');
    out.push(`INSERT INTO ${q(table.name)} (${cols}) VALUES\n  ${values};`);
  }
  return out;
}

/** Splits the MariaDB baseline into tables+keys and business rules (checks and triggers). */
export function splitMigration(sql: string): { schema: string; rules: string } {
  const lines = sql.split('\n');
  const marker = lines.findIndex((l) => l.includes('Business-rule enforcement'));
  if (marker < 0) throw new Error('Business-rule enforcement marker not found in the migration');
  let start = marker;
  while (start > 0 && !(lines[start - 1] ?? '').startsWith('-- ====')) start -= 1;
  start = Math.max(0, start - 1);
  if (!(lines[start] ?? '').startsWith('-- ===='))
    throw new Error('Could not find the section start');
  return { schema: lines.slice(0, start).join('\n'), rules: lines.slice(start).join('\n') };
}

/**
 * phpMyAdmin and the mysql client need `DELIMITER` around trigger bodies,
 * which contain semicolons. Each `CREATE TRIGGER ... END;` block is wrapped.
 */
export function wrapTriggers(rules: string): string {
  const out: string[] = [];
  let body: string[] | null = null;
  for (const line of rules.split('\n')) {
    if (body === null && line.startsWith('CREATE TRIGGER')) body = [line];
    else if (body !== null) {
      if (line === 'END;') {
        out.push('DELIMITER $$', ...body, 'END$$', 'DELIMITER ;');
        body = null;
      } else body.push(line);
    } else out.push(line);
  }
  if (body !== null) throw new Error('Unterminated trigger block');
  return out.join('\n');
}

/** Prisma's bookkeeping table, so a later `prisma migrate deploy` sees the baseline as applied. */
export function prismaHistorySql(
  migrationName: string,
  migrationFile: string,
  id: string,
  at: string,
): string {
  const checksum = createHash('sha256').update(migrationFile).digest('hex');
  return `CREATE TABLE IF NOT EXISTS \`_prisma_migrations\` (
    \`id\` VARCHAR(36) NOT NULL,
    \`checksum\` VARCHAR(64) NOT NULL,
    \`finished_at\` DATETIME(3) NULL,
    \`migration_name\` VARCHAR(255) NOT NULL,
    \`logs\` TEXT NULL,
    \`rolled_back_at\` DATETIME(3) NULL,
    \`started_at\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    \`applied_steps_count\` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (\`id\`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

INSERT INTO \`_prisma_migrations\` (\`id\`, \`checksum\`, \`finished_at\`, \`migration_name\`, \`started_at\`, \`applied_steps_count\`)
VALUES (${sqlLiteral(id)}, ${sqlLiteral(checksum)}, ${sqlLiteral(at)}, ${sqlLiteral(migrationName)}, ${sqlLiteral(at)}, 1);`;
}
