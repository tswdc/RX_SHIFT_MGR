/* eslint-disable @typescript-eslint/no-non-null-assertion -- test assertions */
import assert from 'node:assert/strict';
import { createCipheriv, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  accentFoldedKey,
  canDecryptToken,
  canonicalFromMy,
  canonicalFromPg,
  canonicalJson,
  checkSourceValue,
  collationKey,
  isoToMyDateTime,
  myDateTimeToIso,
  rowHash,
  TableDigest,
  targetDatabaseName,
  toMyParam,
} from './convert';
import { invariantChecks } from './checks';
import { TABLES, type Col } from './spec';

const col = (c: Partial<Col> & Pick<Col, 'kind'>): Col => ({ name: 'c', ...c });

test('timestamps round-trip through the MariaDB form without shifting', () => {
  const d = new Date('2026-12-17T23:59:59.123Z');
  const param = toMyParam(col({ kind: 'ts' }), d);
  assert.equal(param, '2026-12-17 23:59:59.123');
  assert.equal(myDateTimeToIso(String(param)), d.toISOString());
  assert.equal(
    canonicalFromPg(col({ kind: 'ts' }), d),
    canonicalFromMy(col({ kind: 'ts' }), param),
  );
  assert.equal(isoToMyDateTime('2026-01-01T00:00:00.000Z'), '2026-01-01 00:00:00.000');
});

test('MariaDB DATETIME without fractional digits is padded to milliseconds', () => {
  assert.equal(myDateTimeToIso('2026-03-01 08:00:00'), '2026-03-01T08:00:00.000Z');
  assert.equal(myDateTimeToIso('2026-03-01 08:00:00.5'), '2026-03-01T08:00:00.500Z');
});

test('booleans map to 0/1 and compare equal across engines', () => {
  const c = col({ kind: 'bool' });
  assert.equal(toMyParam(c, true), 1);
  assert.equal(toMyParam(c, false), 0);
  assert.equal(canonicalFromPg(c, true), canonicalFromMy(c, 1));
  assert.equal(canonicalFromPg(c, false), canonicalFromMy(c, 0));
});

test('JSON: key order is irrelevant, JSON null differs from SQL NULL', () => {
  const c = col({ kind: 'json', nullable: true });
  const pgText = '{"b": 1, "a": {"z": [1, 2], "y": "ไทย"}}';
  const myText = '{"a":{"y":"ไทย","z":[1,2]},"b":1}';
  assert.equal(canonicalFromPg(c, pgText), canonicalFromMy(c, myText));
  assert.notEqual(canonicalFromPg(c, 'null'), canonicalFromPg(c, null));
  assert.equal(toMyParam(c, 'null'), 'null');
  assert.equal(toMyParam(c, null), null);
  assert.equal(canonicalJson({ b: 1, a: 2 }), '{"a":2,"b":1}');
});

test('empty string, null and text digests stay distinct', () => {
  assert.notEqual(rowHash(['']), rowHash([null]));
  assert.notEqual(rowHash(['a', null]), rowHash([null, 'a']));
});

test('table digest ignores row order and detects changes', () => {
  const hashes = ['a', 'b', 'c'].map((s) => rowHash([s]));
  const x = new TableDigest();
  const y = new TableDigest();
  hashes.forEach((h) => x.add(h));
  [...hashes].reverse().forEach((h) => y.add(h));
  assert.equal(x.checksum, y.checksum);
  assert.equal(x.count, 3);
  const z = new TableDigest();
  [hashes[0]!, hashes[1]!, rowHash(['d'])].forEach((h) => z.add(h));
  assert.notEqual(x.checksum, z.checksum);
});

test('source value checks flag over-length, bad enum, NUL and out-of-range dates', () => {
  assert.deepEqual(checkSourceValue(col({ kind: 'text', maxChars: 3 }), 'abc'), []);
  assert.equal(checkSourceValue(col({ kind: 'text', maxChars: 3 }), 'abcd').length, 1);
  // Thai and emoji count as characters, not bytes, for VARCHAR(n).
  assert.deepEqual(checkSourceValue(col({ kind: 'text', maxChars: 3 }), 'ช่😀'), []);
  assert.equal(checkSourceValue(col({ kind: 'text', maxBytes: 4 }), 'ไทย').length, 1);
  assert.equal(checkSourceValue(col({ kind: 'text', maxChars: 10 }), 'a\u0000b').length, 1);
  assert.equal(checkSourceValue(col({ kind: 'enum', values: ['A'] }), 'B').length, 1);
  assert.equal(checkSourceValue(col({ kind: 'ts' }), new Date('0500-01-01T00:00:00Z')).length, 1);
  assert.equal(checkSourceValue(col({ kind: 'text' }), null).length, 1);
  assert.deepEqual(checkSourceValue(col({ kind: 'text', nullable: true }), null), []);
  // Messages never contain the value.
  assert.ok(
    !checkSourceValue(col({ kind: 'text', maxChars: 1 }), 'secret-value')[0]!.includes('secret'),
  );
});

test('collation keys mirror utf8mb4_unicode_ci for case and trailing spaces', () => {
  assert.equal(collationKey('Ann@Example.com '), collationKey('ann@example.com'));
  assert.equal(accentFoldedKey('José'), accentFoldedKey('jose'));
  // Thai tone marks are not folded.
  assert.notEqual(accentFoldedKey('เช้า'), accentFoldedKey('เชา'));
});

test('only allow-listed databases are accepted as targets', () => {
  assert.equal(targetDatabaseName('mysql://u:p@localhost:3306/rx_shift_mgr'), 'rx_shift_mgr');
  assert.equal(
    targetDatabaseName('mariadb://u:p@localhost/rx_shift_mgr_rehearsal'),
    'rx_shift_mgr_rehearsal',
  );
  assert.throws(() => targetDatabaseName('mysql://u:p@localhost/rx_shift_mgr_test'), /Refusing/);
  assert.throws(() => targetDatabaseName('mysql://u:p@localhost/other_db'), /Refusing/);
  assert.throws(() => targetDatabaseName('mysql://u:p@localhost/'), /name a database/);
});

test('token envelope check uses the user-bound context', () => {
  const keyHex = '8f1c3a5e7b9d0f2a4c6e8b0d1f3a5c7e9b1d3f5a7c9e0b2d4f6a8c0e2b4d6f8a';
  const userId = '11111111-1111-4111-8111-111111111111';
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(keyHex, 'hex'), iv, {
    authTagLength: 16,
  });
  cipher.setAAD(Buffer.from(`UserOAuthToken.refreshToken:${userId}`));
  const ct = Buffer.concat([cipher.update('refresh-token', 'utf8'), cipher.final()]);
  const row = {
    userId,
    encryptedRefreshToken: ct.toString('base64'),
    iv: iv.toString('hex'),
    authTag: cipher.getAuthTag().toString('hex'),
  };
  assert.equal(canDecryptToken(keyHex, row), true);
  assert.equal(
    canDecryptToken(keyHex, { ...row, userId: '22222222-2222-4222-8222-222222222222' }),
    false,
  );
  assert.equal(canDecryptToken('00'.repeat(32).replace(/0/g, '1'), row), false);
});

test('invariant queries exist for both engines and the overlap one is first', () => {
  for (const d of ['postgres', 'mysql'] as const) {
    const checks = invariantChecks(d);
    assert.ok(checks.length >= 9);
    assert.match(checks[0]!.name, /overlapping/);
    assert.ok(checks.every((c) => /LIMIT 20/.test(c.sql)));
  }
  assert.match(invariantChecks('mysql')[0]!.sql, /`ShiftAssignment`/);
  assert.match(invariantChecks('postgres')[0]!.sql, /"ShiftAssignment"/);
});

test('spec lists every column of the MariaDB baseline, in FK-safe table order', () => {
  const sql = readFileSync(
    new URL('../../prisma/mysql/migrations/20261217000000_init/migration.sql', import.meta.url),
    'utf8',
  );
  const tables = [...sql.matchAll(/CREATE TABLE `(\w+)` \(([\s\S]*?)\n\) DEFAULT/g)];
  assert.equal(tables.length, TABLES.length);
  for (const t of TABLES) {
    const m = tables.find((x) => x[1] === t.name);
    assert.ok(m, `table ${t.name} missing from the MariaDB baseline`);
    const cols = [...m[2]!.matchAll(/^\s+`(\w+)` /gm)].map((x) => x[1]).sort();
    assert.deepEqual(t.cols.map((c) => c.name).sort(), cols, `columns of ${t.name}`);
  }
  const order = TABLES.map((t) => t.name);
  const refs = [...sql.matchAll(/ALTER TABLE `(\w+)` ADD CONSTRAINT[^;]*REFERENCES `(\w+)`/g)];
  for (const [, child, parent] of refs) {
    assert.ok(
      order.indexOf(parent!) < order.indexOf(child!),
      `${parent} must load before ${child}`,
    );
  }
});
