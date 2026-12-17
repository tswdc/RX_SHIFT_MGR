# RX Shift Manager

Mobile-first on-duty shift management web app for a pharmacy: multiple pharmacists
per shift, fair automatic scheduling and swaps limited per person per month (configurable).
Architecture and data model: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Thai user manual: [docs/USER_MANUAL.th.md](docs/USER_MANUAL.th.md).

## Requirements

- Node.js 22.12+ and npm 10+
- PostgreSQL 16+ **or** MySQL 8+ / MariaDB 10.6+ (the engine follows the `DATABASE_URL` scheme, see [Choosing a database](#choosing-a-database))
- A Microsoft Entra ID tenant with an API and a SPA app registration (see `.env.example`)

## Getting started

```bash
cp .env.example .env          # then fill in DATABASE_URL, TOKEN_ENCRYPTION_KEY_HEX and the Entra ID values
npm install                   # also generates the Prisma client
npm run db:deploy             # apply migrations
npm run db:seed               # Morning/Evening tags + SEED_ADMIN_EMAIL as admin
npm run dev                   # API on :4000, web on :5173 (proxies /api)
```

Check the API with `curl http://localhost:4000/api/health`.

## Choosing a database

The same code base runs on PostgreSQL (default) or MySQL / MariaDB. Set `DATABASE_URL`
(and `TEST_DATABASE_URL`) and everything else follows from the URL scheme:

| Engine                   | `DATABASE_URL`                                  | Schema / migrations                            |
| ------------------------ | ----------------------------------------------- | ---------------------------------------------- |
| PostgreSQL 16+           | `postgresql://user:pass@host:5432/rx_shift_mgr` | `apps/api/prisma/schema.prisma`, `migrations/` |
| MySQL 8+ / MariaDB 10.6+ | `mysql://user:pass@host:3306/rx_shift_mgr`      | `apps/api/prisma/mysql/`                       |

Create an empty database (MySQL: `CREATE DATABASE rx_shift_mgr CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`),
then `npm run db:deploy && npm run db:seed` as above. Both Prisma clients are generated on `npm install`.

**MariaDB in Docker (local development):** `docker compose -f docker-compose.mariadb.yml up -d` starts MariaDB 11 with
database `rx_shift_mgr` (plus `rx_shift_mgr_test` for `npm test`) and the root password you set as `MARIADB_ROOT_PASSWORD` in your (uncommitted) `.env`
(`MARIADB_DATABASE` can override the database name). Then set in `.env`:

```
DATABASE_URL=mysql://root:change-me@localhost:3306/rx_shift_mgr
TEST_DATABASE_URL=mysql://root:change-me@localhost:3306/rx_shift_mgr_test
```

and run `npm run db:deploy && npm run db:seed`. Use a throwaway password and never reuse it outside local development.

Notes for maintainers:

- `prisma/schema.prisma` stays the single source of truth for models. After editing it run
  `npm run db:sync-mysql -w @rx/api` to regenerate `prisma/mysql/schema.prisma` (`db:check-mysql` fails if it is stale).
- A model change needs **two** migrations: the usual one (`npm run db:migrate`) and a hand-written one in
  `apps/api/prisma/mysql/migrations/`.
- On MySQL the business rules are enforced with CHECKs and triggers like on PostgreSQL, with one exception:
  MySQL has no deferred constraints, so "a pharmacist never holds two overlapping assignments" is enforced by the
  API (under row locks) but not by a database trigger. Everything else (seat capacity, one pending swap per
  assignment, swap marker rules, token/email log rules) is also enforced by the database.
- Run the tests against either engine by pointing `TEST_DATABASE_URL` at it.

## Deploying on Plesk

No shell needed: see [docs/DEPLOY_PLESK.md](docs/DEPLOY_PLESK.md).

## Scripts

| Command              | What it does                                                                        |
| -------------------- | ----------------------------------------------------------------------------------- |
| `npm run dev`        | API (tsx watch) and web (Vite) together                                             |
| `npm run build`      | Production build of API (`apps/api/dist`) and web (`apps/web/dist`)                 |
| `npm run typecheck`  | `tsc` in every workspace                                                            |
| `npm run lint`       | ESLint across the repo                                                              |
| `npm test`           | API integration tests against `TEST_DATABASE_URL` (a separate, disposable database) |
| `npm run db:migrate` | Create/apply a migration in development                                             |
| `npm run db:studio`  | Prisma Studio                                                                       |

## Using it on a phone

It is a regular website: open the deployed address in Safari or Chrome. There is
nothing to install, and the app always loads fresh data from the server (no
offline cache).
