# PostgreSQL to MariaDB data migration

One-off tool: `apps/api/scripts/pg-to-mysql/`. It reads PostgreSQL (read-only snapshot) and loads
the MariaDB schema created by `prisma/mysql/migrations`. PostgreSQL is never written to.

## Safety

- Targets are limited to an allow-list: `rx_shift_mgr` and `rx_shift_mgr_rehearsal`
  (`scripts/pg-to-mysql/spec.ts`). `rx_shift_mgr_test` and any other database are refused.
- Use a MariaDB user that only has privileges on those databases, not `root`:

  ```sql
  CREATE DATABASE rx_shift_mgr_rehearsal CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
  CREATE USER 'rx_migrator'@'%' IDENTIFIED BY '<choose a password>';
  GRANT ALL ON rx_shift_mgr.* TO 'rx_migrator'@'%';
  GRANT ALL ON rx_shift_mgr_rehearsal.* TO 'rx_migrator'@'%';
  ```

- Connection strings go in the environment or an untracked `.env.migrate` (covered by
  `.gitignore`), never in the repo. The tool prints no connection strings and no row contents;
  the JSON report holds counts, checksums and ids only (`migration-report-*.json` is ignored).

## Settings

```
PG_SOURCE_URL=postgresql://user:pass@host:5432/rx_shift_mgr?schema=public
MYSQL_TARGET_URL=mysql://rx_migrator:pass@localhost:3306/rx_shift_mgr_rehearsal
TOKEN_ENCRYPTION_KEY_HEX=<same key the app uses>   # optional: proves every stored token decrypts
```

## Steps

1. Create the MariaDB schema in the target: point `DATABASE_URL` at it and run
   `npx prisma migrate deploy --schema prisma/mysql/schema.prisma` from `apps/api`.
2. Dry run (reads PostgreSQL only, writes nothing):
   `npm run db:migrate-pg-to-mysql -w @rx/api -- --dry-run`
3. Rehearsal into `rx_shift_mgr_rehearsal`:
   `... -- --load --truncate --confirm-target rx_shift_mgr_rehearsal`
4. Cutover: stop the API, take a `pg_dump -Fc` and a `mysqldump rx_shift_mgr`, run
   `... -- --load --truncate --confirm-target rx_shift_mgr` (with `MYSQL_TARGET_URL` on
   `rx_shift_mgr`), switch `DATABASE_URL` to the `mysql://` URL, start the API.
5. Later check: `... -- --verify` compares both sides again without writing.

## Making an importable `.sql` file (phpMyAdmin / Plesk, no shell)

With only a `pg_dump -Fc` file: restore it into a scratch PostgreSQL (use a `pg_restore` at least as
new as the one that made the dump), then run

```
... -- --emit-sql --out rx_shift_mariadb.sql
```

It runs the same preflight checks, then writes one file: tables and keys, the data, then the CHECK
constraints and triggers (wrapped in `DELIMITER` blocks), and the Prisma migration history row.
Triggers come after the data on purpose: the swap-request insert trigger describes a NEW request,
so it would reject historical ACCEPTED requests whose assignments have since changed hands.
Import it into an EMPTY utf8mb4 database. Non-ASCII text is written as hex literals, so the
importer's charset setting cannot corrupt it. `--data-only` skips the schema and triggers.

## What it does and checks

- Preflight on PostgreSQL: values that MariaDB would reject (over-length text, bad enum, NUL,
  out-of-range dates), keys that collide under `utf8mb4_unicode_ci`, token decryption, and the
  invariant queries in `checks.ts`, including the pharmacist-overlap rule that MariaDB does not
  enforce. Any error stops the run before anything is written.
- Load: ONE MariaDB transaction, tables in foreign-key order, all columns explicit. It then
  verifies inside that transaction (row counts, order-independent content checksums, invariants,
  token decryption) and commits only if everything matches. Otherwise it rolls back.
- Existing rows in the target are refused unless `--truncate` is given.
- Known limit: `--load` inserts into a database that already has the triggers, so historical
  `ACCEPTED` swap requests are rejected by `ShiftSwapRequest_integrity_ins_trg`. Use `--emit-sql`
  (triggers created after the data) for data that contains accepted swaps.
- Instants are stored as UTC `DATETIME(3)`; the session time zone is `+00:00`.

## Rollback

PostgreSQL is untouched. Before the app is switched, a failed or unwanted load leaves nothing
(rolled back) or can be emptied with `--truncate`. After the switch, point `DATABASE_URL` back at
PostgreSQL; changes made on MariaDB in between are not copied back.

## Tests

`npm run test:migration -w @rx/api` (no database needed).
