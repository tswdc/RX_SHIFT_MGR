# RX Shift Manager

Mobile-first on-duty shift management web app for a pharmacy: multiple pharmacists
per shift, fair automatic scheduling and swaps limited per person per month (configurable).
Architecture and data model: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Thai user manual: [docs/USER_MANUAL.th.md](docs/USER_MANUAL.th.md).

## Requirements

- Node.js 22.12+ and npm 10+
- PostgreSQL 16+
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
