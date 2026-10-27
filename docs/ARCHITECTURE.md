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
│           └── contracts/        # (Phase 2+) zod request/response schemas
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
│   │       ├── lib/              # prisma, logger, (Phase 2+) errors, tokens, time
│   │       ├── generated/prisma/ # Prisma client (generated, git-ignored)
│   │       ├── types/express.d.ts
│   │       ├── middleware/       # (P2) authenticate, requireRole, validate, errorHandler
│   │       ├── modules/          # one folder per feature: *.routes.ts, *.service.ts, *.schemas.ts
│   │       │   ├── auth/         # (P2) GET /api/auth/me
│   │       │   ├── personnel/    # (P2) CRUD + CSV/XLSX bulk import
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

1. **Architecture, PWA setup, schema** (this change)
2. Backend core and auth: Entra ID middleware, RBAC, Personnel CRUD + import
3. Shift engine, fair scheduler, swap engine, emails, cron
4. Mobile-first frontend
