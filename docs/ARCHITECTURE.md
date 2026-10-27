# RX Shift Manager: architecture

Mobile-first PWA for pharmacy on-duty scheduling: several pharmacists per shift,
fair automatic assignment that balances Morning/Evening shifts, and one-level
shift swaps with email Accept/Decline links.

## System overview

```
 Phone / desktop browser (installed PWA)
 ┌───────────────────────────────────────────┐
 │ React 19 + Vite + Tailwind 4 + shadcn/ui    │  @azure/msal-react
 │ FullCalendar 7 (grid ≥768px, list <768px) │──── loginRedirect ────► Entra ID (single tenant)
 │ Service worker (vite-plugin-pwa/Workbox)   │◄─── access token ──────┘
 └───────────────┬───────────────────────────┘
                 │ HTTPS  Authorization: Bearer <Entra access token>
 ┌───────────────▼───────────────────────────┐
 │ Express 5 API (TypeScript)                  │  jose: verify token against tenant JWKS
 │  auth → RBAC guard → zod validation → service│  @azure/msal-node: confidential client (Graph)
 │  node-cron: reminders (15 min), swap expiry │  nodemailer: transactional email
 └───────────────┬───────────────────────────┘
                 │ Prisma 7 (driver adapter: pg)
 ┌───────────────▼───────────────────────────┐
 │ PostgreSQL 16+                              │  constraints + triggers enforce the
 │                                             │  business rules as a last line of defence
 └───────────────────────────────────────────┘
```

### Authentication

1. The SPA signs in with `@azure/msal-react` against
   `https://login.microsoftonline.com/{tenant}`. Mobile browsers always use
   `loginRedirect` (popups are blocked by iOS Safari / Android Chrome); desktop
   uses redirect too for one consistent flow.
2. The SPA requests the API scope (`api://<api-client-id>/access_as_user`) and
   sends the access token as a Bearer header.
3. The API verifies signature (tenant JWKS), issuer, audience and expiry with
   `jose`, then resolves the local `User` by `oid` → `azureAdObjectId`, falling
   back to a case-insensitive email match on first sign-in (and stores the
   `oid`). Inactive or unknown users get 403 unless `AZURE_AD_AUTO_PROVISION=true`.
4. `requireRole('ADMIN')` guards admin routes. Role lives in our database, not
   in Entra ID, so admins manage it from the Personnel screen.

The Entra access token is the session: it is short-lived, MSAL refreshes it
silently, and the API stays stateless (no server session store to scale).

### Swap email links

Accept/Decline links carry a random token; only its SHA-256 hash is stored
(`ShiftSwapRequest.actionToken`). The link opens a confirmation page in the web
app, which POSTs the decision. A GET never changes state, so email link
scanners and previews cannot accept a swap by prefetching it. The hash is
cleared when the request leaves `PENDING`, so a cancelled, declined, expired or
accepted request's link only shows its final status (for example _"This swap
request was cancelled by the requester."_).

## API (Phase 2)

All routes except `/api/health` need `Authorization: Bearer <Entra access token>`.
Errors are JSON `{ "error": { "code", "message", "details?" } }`.

| Method | Path                                     | Role   | Purpose                                                                   |
| ------ | ---------------------------------------- | ------ | ------------------------------------------------------------------------- |
| GET    | `/api/health`                            | public | Liveness + database check                                                 |
| GET    | `/api/auth/me`                           | any    | Signed-in user's profile and role                                         |
| GET    | `/api/personnel/coworkers`               | any    | Active staff (id, name, email, role)                                      |
| GET    | `/api/personnel`                         | ADMIN  | Search/filter/paginate (`search`, `role`, `isActive`, `page`, `pageSize`) |
| POST   | `/api/personnel`                         | ADMIN  | Add a person (`email`, `fullName`, `role`, `isActive`)                    |
| GET    | `/api/personnel/:id`                     | ADMIN  | One person                                                                |
| PATCH  | `/api/personnel/:id`                     | ADMIN  | Edit, change role, activate/deactivate                                    |
| DELETE | `/api/personnel/:id`                     | ADMIN  | Delete someone with no shift history                                      |
| POST   | `/api/personnel/import`                  | ADMIN  | Bulk upsert from `.csv`/`.xlsx` (`file` field, `?dryRun=true`)            |
| GET    | `/api/personnel/import/template`         | ADMIN  | CSV template                                                              |
| GET    | `/api/personnel/directory-lookup?email=` | ADMIN  | Check the email exists in the tenant (Graph)                              |

Personnel rules:

- Emails are trimmed, lower-cased and unique regardless of case.
- An admin cannot demote, deactivate or delete themselves, and no change may
  leave the organization without an active admin (admin rows are locked while
  checking, so concurrent demotions cannot both pass).
- Deactivating someone cancels their PENDING swap requests and releases their
  future seats so auto-assign can refill them; past assignments stay. They can
  no longer sign in.
- Delete is only for people who never worked a shift; otherwise it returns 409
  and asks for deactivation, keeping schedule history and analytics intact.
- Import is all-or-nothing. Headers are matched loosely (`Email`, `Full Name`,
  `name`, ...), semicolon CSVs and a UTF-8 BOM are handled, a blank role means
  PHARMACY, and every bad row (invalid email, missing name, unknown role,
  duplicate in the file) is reported with its spreadsheet row number. Existing
  people keep their active status; only name and role are updated. Max 2,000
  rows / 2 MB.
- Directory lookup uses `@azure/msal-node` (client credentials) and needs the
  API registration to have the `User.Read.All` application permission with
  admin consent; without a client secret it returns 501.

## Repository layout

npm workspaces monorepo. `@rx/shared` ships TypeScript source and is compiled
into each app by its bundler (tsup for the API, Vite for the web app).

```
RX_SHIFT_MGR/
├── .env.example                  # single env file for API, Prisma and web (VITE_*)
├── package.json                  # workspaces + root scripts (dev, build, lint, db:*)
├── tsconfig.base.json            # strict TS settings shared by all packages
├── eslint.config.js
├── docs/ARCHITECTURE.md
├── packages/
│   └── shared/                   # @rx/shared
│       └── src/
│           ├── index.ts
│           ├── domain.ts         # roles, swap statuses, 24h rule, breakpoints
│           └── contracts/        # zod request schemas + DTO types (personnel, errors)
├── apps/
│   ├── api/                      # @rx/api: Express + Prisma
│   │   ├── prisma.config.ts
│   │   ├── prisma/
│   │   │   ├── schema.prisma
│   │   │   ├── migrations/20261027000000_init/migration.sql
│   │   │   └── seed.ts           # Morning/Evening tags + first admin
│   │   └── src/
│   │       ├── server.ts         # process entry, graceful shutdown
│   │       ├── app.ts            # express app factory (used by tests too)
│   │       ├── config/env.ts     # zod-validated environment
│   │       ├── lib/              # prisma, logger, errors, validation, msal (Graph)
│   │       ├── generated/prisma/ # Prisma client (generated, git-ignored)
│   │       ├── types/express.d.ts
│   │       ├── middleware/       # authenticate, requireRole, errorHandler
│   │       ├── modules/          # one folder per feature: *.routes.ts, *.service.ts, *.schemas.ts
│   │       │   ├── auth/         # Entra token verifier, user resolver, GET /api/auth/me
│   │       │   ├── personnel/    # CRUD + CSV/XLSX bulk import
│   │       │   ├── shift-tags/   # (P3)
│   │       │   ├── shifts/       # (P3) CRUD, recurring series, capacity
│   │       │   ├── assignments/  # (P3) manual assign/unassign, my shifts
│   │       │   ├── scheduler/    # (P3) fair auto-assign engine
│   │       │   ├── swaps/        # (P3) create / cancel / accept / decline
│   │       │   └── analytics/    # (P3) summary + per-pharmacist tag counts
│   │       ├── emails/           # (P3) mailer + responsive single-column templates
│   │       └── jobs/             # (P3) reminder worker, swap expiry
│   └── web/                      # @rx/web: React PWA
│       ├── index.html            # manifest link + iOS home-screen meta
│       ├── vite.config.ts        # Tailwind, PWA (Workbox), /api dev proxy
│       ├── components.json       # shadcn/ui config
│       ├── public/
│       │   ├── manifest.json     # PWA manifest
│       │   └── icons/            # 192/512/maskable/apple-touch + SVG
│       └── src/
│           ├── main.tsx
│           ├── app/              # (P4) providers, router, AppShell
│           ├── components/
│           │   ├── ui/           # (P4) shadcn primitives: button, drawer (vaul), dialog, ...
│           │   ├── layout/       # (P4) BottomNav (<768px), Sidebar (≥768px)
│           │   ├── calendar/     # (P4) AdaptiveCalendar, CapacityBadge, AvatarStack
│           │   ├── shifts/ swaps/ admin/
│           ├── features/         # (P4) schedule, my-shifts, swaps, summary, admin, auth
│           ├── hooks/            # (P4) useIsDesktop, useResponsiveSheet
│           ├── lib/              # utils (cn), (P4) api client, msal config
│           └── styles/index.css  # Tailwind 4 theme tokens, 44px `tap` spacing
```

## Data model

See `apps/api/prisma/schema.prisma`. The `Shift` slot (time window +
`requiredStaffCount`) is separate from `ShiftAssignment` (one pharmacist in one
seat). Times are `timestamptz`; `ShiftTag` default times are wall-clock
`"HH:MM"` in `APP_TIMEZONE`.

| Rule                                                                                       | API                                                                        | Database                                                                                                    |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Pharmacist at most once per shift                                                          | checked                                                                    | `@@unique([shiftId, userId])`                                                                               |
| Seats ≤ `requiredStaffCount`                                                               | checked                                                                    | trigger, row-locks the shift                                                                                |
| Headcount not lowered below assigned                                                       | checked                                                                    | trigger                                                                                                     |
| No overlapping shifts per pharmacist                                                       | checked                                                                    | deferred constraint trigger + advisory lock                                                                 |
| One-level swap (`isSwapped` is final)                                                      | 400 _"Shifts that have already been swapped once cannot be swapped again"_ | trigger blocks re-assigning or unlocking a swapped assignment; new request on a swapped assignment rejected |
| One PENDING request per assignment                                                         | checked on both sides                                                      | partial unique indexes per side                                                                             |
| Token only while PENDING; `cancelledAt` iff CANCELLED; `respondedAt` iff ACCEPTED/DECLINED | set together                                                               | CHECK constraints                                                                                           |
| 24-hour rule                                                                               | checked at create and in the accept transaction                            | `expiresAt` + expiry job                                                                                    |
| `endTime > startTime`, headcount ≥ 1, `#RRGGBB`, `HH:MM`                                   | zod                                                                        | CHECK constraints                                                                                           |

Database errors raised by these rules use SQLSTATE `23514`/`23505`; the API's
error handler maps them to 400/409 responses.

## Fair auto-assignment (Phase 3)

For a date range: load active `PHARMACY` users and their assignments in the
range, tallied per tag and in total. Walk open seats chronologically; for each,
drop candidates already on the shift or holding an overlapping assignment, then
sort by (count for this shift's tag ↑, total in range ↑, deterministic rotation
seeded by the shift id). Take the first, update the in-memory tallies, and write
all assignments in one `prisma.$transaction`. Seats with no eligible candidate
are reported back as unfilled rather than silently skipped.

## Delivery phases

1. **Architecture, PWA setup, schema** (done)
2. **Backend core and auth** (done): Entra ID middleware, RBAC, Personnel CRUD + import
3. Shift engine, fair scheduler, swap engine, emails, cron
4. Mobile-first frontend
