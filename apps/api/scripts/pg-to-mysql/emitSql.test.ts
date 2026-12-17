/* eslint-disable @typescript-eslint/no-non-null-assertion -- test assertions */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  insertStatements,
  prismaHistorySql,
  splitMigration,
  sqlLiteral,
  wrapTriggers,
} from './emitSql';
import { TABLES } from './spec';

const baseline = readFileSync(
  new URL('../../prisma/mysql/migrations/20261217000000_init/migration.sql', import.meta.url),
  'utf8',
);

test('plain ASCII is quoted, everything risky is a utf8mb4 hex literal', () => {
  assert.equal(sqlLiteral(null), 'NULL');
  assert.equal(sqlLiteral(42), '42');
  assert.equal(sqlLiteral('abc 123'), "'abc 123'");
  assert.equal(sqlLiteral(''), "''");
  assert.equal(sqlLiteral("it's"), `_utf8mb4 0x${Buffer.from("it's").toString('hex')}`);
  assert.equal(sqlLiteral('a\\b'), `_utf8mb4 0x${Buffer.from('a\\b').toString('hex')}`);
  assert.equal(sqlLiteral('ไทย'), `_utf8mb4 0x${Buffer.from('ไทย').toString('hex')}`);
  assert.equal(
    sqlLiteral('line\nbreak'),
    `_utf8mb4 0x${Buffer.from('line\nbreak').toString('hex')}`,
  );
  assert.throws(() => sqlLiteral(Number.NaN));
});

test('inserts are batched and name every column', () => {
  const t = TABLES[0]!;
  const row = t.cols.map((_, i) => i);
  const stmts = insertStatements(t, [row, row, row], 2);
  assert.equal(stmts.length, 2);
  assert.match(stmts[0]!, /^INSERT INTO `ShiftTag` \(`id`, `name`/);
  assert.equal((stmts[0]!.match(/\n {2}\(/g) ?? []).length, 2);
});

test('baseline splits before the business rules and every trigger is wrapped', () => {
  const { schema, rules } = splitMigration(baseline);
  assert.ok(schema.includes('CREATE TABLE `AuditLog`'));
  assert.ok(!schema.includes('CREATE TRIGGER'));
  assert.ok(rules.includes('Business-rule enforcement'));
  const wrapped = wrapTriggers(rules);
  const triggers = (rules.match(/^CREATE TRIGGER/gm) ?? []).length;
  assert.ok(triggers >= 8);
  assert.equal((wrapped.match(/^DELIMITER \$\$$/gm) ?? []).length, triggers);
  assert.equal((wrapped.match(/^END\$\$$/gm) ?? []).length, triggers);
  assert.equal((wrapped.match(/^DELIMITER ;$/gm) ?? []).length, triggers);
  // Nothing from the original rules is lost.
  assert.equal(
    wrapped.replace(/DELIMITER \$\$\n|END\$\$\nDELIMITER ;/g, 'X').includes('CREATE TRIGGER'),
    true,
  );
  assert.throws(() => wrapTriggers('CREATE TRIGGER t\nBEGIN'), /Unterminated/);
});

test('prisma history row carries the sha256 of the migration file', () => {
  const sql = prismaHistorySql('m1', 'abc', 'id-1', '2026-01-01 00:00:00.000');
  assert.match(sql, /ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad/);
  assert.match(sql, /'m1'/);
});
