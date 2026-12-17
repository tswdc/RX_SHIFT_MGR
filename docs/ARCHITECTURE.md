# RX Shift Manager: architecture

Mobile-first web app for pharmacy on-duty scheduling: several pharmacists per shift,
fair automatic assignment that balances Morning/Evening shifts, and shift swaps
(limited per person per month) with email Accept/Decline links.

## System overview

```
 Phone / desktop browser (plain web app, no install)
 ┌───────────────────────────────────────────┐
 │ React 19 + Vite + Tailwind 4 + shadcn/ui    │  @azure/msal-react
 │ FullCalendar 7 (grid ≥768px, list <768px) │──── loginRedirect ────► Entra ID (single tenant)
 │ No service worker: always online, no cache │◄─── access token ──────┘
 └───────────────┬───────────────────────────┘
                 │ HTTPS  Authorization: Bearer <Entra access token>
 ┌───────────────▼───────────────────────────┐
 │ Express 5 API (TypeScript)                  │  jose: verify token against tenant JWKS
 │  auth → RBAC guard → zod validation → service│  @azure/msal-node: confidential client (Graph)
 │  node-cron: reminders (15 min), swap expiry │  nodemailer: transactional email
 └───────────────┬───────────────────────────┘
                 │ Prisma 7 (driver adapter: pg / mariadb)
 ┌───────────────▼───────────────────────────┐
 │ PostgreSQL 16+ (or MySQL 8+ / MariaDB)      │  constraints + triggers enforce the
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
   in Entra ID, so admins manage it from the Personnel screen. An admin can also
   be a pharmacist (`User.worksShifts`): only people with `worksShifts` can be
   assigned shifts, auto-scheduled, counted per pharmacist and swap partners.
   Pharmacy staff always work shifts; new admins default to not working them.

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
| POST   | `/api/personnel`                         | ADMIN  | Add a person (`email`, `fullName`, `role`, `worksShifts`, `isActive`)     |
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
  people keep their active status; only name, role and works-shifts are updated. An optional `worksShifts` column (yes/no) lets an admin also work shifts; blank keeps the current value (new admins: no). Max 2,000
  rows / 2 MB.
- Directory lookup uses `@azure/msal-node` (client credentials) and needs the
  API registration to have the `User.Read.All` application permission with
  admin consent; without a client secret it returns 501.

## API (Phase 3)

| Method            | Path                                        | Role      | Purpose                                                                                                           |
| ----------------- | ------------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------- |
| GET               | `/api/shift-tags`                           | any       | Tags with default times/headcount                                                                                 |
| POST/PATCH/DELETE | `/api/shift-tags[/:id]`                     | ADMIN     | Manage tags (in-use tags can't be deleted)                                                                        |
| GET               | `/api/shifts?from&to`                       | any       | Calendar feed (≤ 62 days) with capacity, assignees, swap flags; filters `tagId`, `userId`, `mine`, `understaffed` |
| POST              | `/api/shifts`                               | ADMIN     | One shift on a local date; times/headcount default from the tag                                                   |
| POST              | `/api/shifts/recurring`                     | ADMIN     | Clone a slot onto chosen weekdays over a range (≤ 1 year)                                                         |
| PATCH/DELETE      | `/api/shifts/:id`                           | ADMIN     | Edit / delete one shift                                                                                           |
| PATCH/DELETE      | `/api/shifts/series/:groupId`               | ADMIN     | Edit / delete a series from `fromDate` (default today)                                                            |
| POST              | `/api/shifts/:id/assignments`               | ADMIN     | Assign a pharmacist (`?notify=false` to skip email)                                                               |
| DELETE            | `/api/shifts/:id/assignments/:assignmentId` | ADMIN     | Unassign                                                                                                          |
| POST              | `/api/shifts/batch-assignments`             | ADMIN     | Atomic batch assign / unassign `{ assign, unassign, notify? }`                                                    |
| GET               | `/api/assignments/me`                       | any       | My shifts with co-workers, `canSwap` and the reason when locked                                                   |
| POST              | `/api/scheduler/auto-assign`                | ADMIN     | Fair auto-assign `{ from, to, dryRun?, notify?, minRestHours? }`                                                  |
| GET               | `/api/swaps`                                | any       | My requests (`direction=sent\|received\|all`, `status`)                                                           |
| GET               | `/api/swaps/options?assignmentId=`          | any       | Colleagues' shifts I could swap with right now                                                                    |
| POST              | `/api/swaps`                                | any       | Propose `{ requesterAssignmentId, targetAssignmentId }`                                                           |
| POST              | `/api/swaps/:id/cancel`                     | requester | Cancel while PENDING                                                                                              |
| POST              | `/api/swaps/:id/accept` \| `/decline`       | target    | Respond while signed in                                                                                           |
| GET               | `/api/public/swaps/link?requestId&token`    | link      | What the email link page shows                                                                                    |
| POST              | `/api/public/swaps/respond`                 | link      | `{ requestId, token, decision: ACCEPT\|DECLINE }`                                                                 |
| GET               | `/api/analytics/summary?from&to`            | any       | Totals, open/filled seats, per tag, my counts; per-pharmacist for admins                                          |

### Swap engine

Every rule is checked when the request is created and again inside the
acceptance transaction, after row-locking the request and both assignments:

1. Both assignments exist, belong to the users on the request, are on
   different shifts, and the target is an active PHARMACY user.
2. **Monthly limit:** each person may complete at most `SWAP_MAX_PER_PERSON`
   swaps (default 5) per calendar month in the pharmacy time zone. A swap counts
   for both people, admin swaps count, and the month is the one in which the
   swap was accepted. Counted from ACCEPTED requests, so there is no counter to
   drift. Either person at the limit → 400 _"<name> has used all N swaps this
   month"_. A shift that was swapped before can be swapped again.
3. **24-hour rule:** now ≤ (earlier start − 24 h). The request stores this as
   `expiresAt`; answering later marks it EXPIRED, and a job expires idle ones.
4. **Single active request:** neither assignment is in another PENDING request,
   on either side.
5. **Co-worker / overlap:** neither person already works the shift they would
   receive, and neither would end up with time-overlapping shifts.

Accepting swaps `userId` on both rows, sets `isSwapped = true`,
`swappedFromUserId` and `reminderSent = false` on both, marks the request
ACCEPTED and clears the token, all in one `prisma.$transaction`; then both
people are emailed. Declining changes nothing. `isSwapped` only marks that an
assignment has changed hands; it no longer blocks anything, but admin
unassign and the planning grid still refuse swapped assignments to keep the
history. Cancelling (requester
only, PENDING only) clears the token; opening the old email link then shows
_"This swap request was cancelled by the requester."_

When an admin moves, deletes or unassigns a shift, pending swaps on it are
cancelled and both people are told why. Moving a shift also re-arms reminders.

### Background jobs (`CRON_ENABLED=true`, or HTTP triggers with `CRON_SECRET`)

Jobs run either in-process (node-cron, `CRON_ENABLED=true`) or when an external
scheduler calls `GET|POST /api/cron/run[/<job>]` with `CRON_SECRET` (Plesk
Scheduled Tasks; see `DEPLOY_PLESK.md`). Both paths go through `runJob`, which
holds a database lock per job (PostgreSQL advisory lock / MySQL `GET_LOCK`), so
overlapping triggers or extra app copies skip instead of running twice.

- **Reminders** (`REMINDER_CRON`, every 15 min): assignments whose shift starts
  between now + 23 h 45 m and now + 24 h 15 m with `reminderSent = false`.
  Each row is claimed (`reminderSent` false → true) before its email is sent, so
  overlapping runs never double-send; a failed send releases the claim for the
  next run.
- **Swap expiry** (`SWAP_EXPIRY_CRON`, every 5 min): PENDING requests past
  `expiresAt` become EXPIRED and the requester is told.

### Emails

`apps/api/src/emails`: a single-column, table-based layout (max 560 px), all
styles inline, with full-width "bulletproof" 48 px buttons (above the 44×44 px
touch minimum) and a plain-text part. Templates: swap request (Agree/Decline),
cancelled, accepted (both parties), declined, expired, 24-hour reminder
("Upcoming Shift Tomorrow"), and new assignments. Delivery goes through the
`EmailService`, described next.

### Email service and provider routing

Every message goes through `EmailService.send()` (`emails/EmailService.ts`),
which writes one `EmailNotificationLog` row per message and picks a provider:

1. **Peer-to-peer swap mail** (request, cancel, accept/decline answer) names a
   `senderUserId`. With `GRAPH_DELEGATED_MAIL_ENABLED=true` and a connected
   mailbox, the token vault exchanges the sender's stored refresh token
   (`acquireTokenByRefreshToken`), saves the rotated refresh token under a new
   IV, and the message goes out from their own mailbox via
   `POST /v1.0/me/sendMail` (`@microsoft/microsoft-graph-client`).
2. **System notices** (reminders, expiry, new assignments, the colleague's own
   confirmation, cancellations caused by schedule changes) have no sender and
   use the system providers from `EMAIL_TRANSPORT`:
   - `graph_admin`: from the mailbox of an admin who connected it in the app
     (`SYSTEM_MAIL_ADMIN_EMAIL`, or any active admin with a valid token, most
     recently refreshed first; revoked ones are skipped and flagged for
     re-consent), then SMTP if `SMTP_HOST` is set. With no admin and no SMTP
     the row is logged FAILED and retried on the next run. The log records the
     sending admin as `senderUserId` and their address in `providerMessageId`.
   - `graph`: app-only Graph from `GRAPH_SENDER_MAILBOX`, then SMTP.
   - `smtp`: SMTP only. `log`: a logger.

   Only the admin's token is used for system mail; a pharmacist's token is
   only ever used for their own swap mail.

3. **Fallback.** If the sender never connected, Graph keeps failing, or the
   token is unusable, the system provider sends it with `Reply-To` set to the
   pharmacist and a notice at the top. When Entra ID answers `invalid_grant`
   (e.g. AADSTS700082/700084), the vault atomically marks the token revoked
   with the reason, the notice reads _"This message was sent by the system on
   behalf of [User] due to an expired authorization session."_, and the app
   shows a Reconnect banner until they consent again.

Resilience:

- Each provider is retried up to `EMAIL_MAX_ATTEMPTS` on 429, 5xx and network
  errors: exponential backoff with full jitter, or exactly the `Retry-After`
  Graph asks for (up to `EMAIL_RETRY_MAX_DELAY_MS`; longer asks fail over to
  the next provider). 401/403 fail over at once. Attempts are counted in the
  log row, which shows `RETRYING` meanwhile.
- **Idempotency:** each message carries a SHA-256 `idempotencyKey`: reminders
  hash assignment + shift start + assignee + type; swap mail hashes request +
  type + event + recipient. A second send with the same key is skipped (cron
  reruns, races, the expiry job and a late link click both expiring a request).
  A FAILED row, or one left QUEUED by a crashed process for over 10 minutes, is
  taken over and retried; the reminder worker releases its claim on failure so
  the next run does exactly that.

Mailbox consent (`modules/mail-consent`): `POST /api/mail-consent/start` returns
the Microsoft sign-in URL (authorization code + PKCE on the API's confidential
client, scopes `offline_access Mail.Send User.Read`). The `state` is an AES-GCM
envelope of {user, nonce, PKCE verifier, expiry} and must return with the
matching HttpOnly nonce cookie. `GET /api/mail-consent/callback` redeems the
code, checks that the consenting account's `oid` is the signed-in user's, stores
the refresh token in the vault and redirects to `/my-shifts?mailConsent=…`.
`GET /api/mail-consent` is the status the banner reads; `DELETE` disconnects.

Connecting is automatic after sign-in: when a user who may connect has no
stored token, the web app starts the flow once per tab with `silent: true`
(`prompt=none`, no Microsoft UI). With tenant-wide admin consent for the
delegated permissions this finishes without any screen. If Microsoft needs the
user (`interaction_required` / `consent_required` / `login_required`), the app
shows the consent screen once per user and browser; after that, or if they
decline, the banner's Connect button remains. A revoked token is never
reconnected automatically: the Reconnect banner stays until the user acts.
`returnTo` (an app path) brings the user back to the page they were on.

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
│   │       │   ├── shifts/       # CRUD, recurring series, capacity
│   │       │   ├── assignments/  # manual assign/unassign, my shifts
│   │       │   ├── scheduler/    # fair auto-assign engine
│   │       │   ├── swaps/        # create / cancel / accept / decline
│   │       │   └── analytics/    # summary + per-pharmacist tag counts
│   │       ├── emails/           # EmailService, providers, token vault, MSAL adapter, templates
│   │       └── jobs/             # reminder worker, swap expiry
│   └── web/                      # @rx/web: React web app
│       ├── index.html            # viewport + icons
│       ├── vite.config.ts        # Tailwind, /api dev proxy
│       ├── components.json       # shadcn/ui config
│       ├── public/
│       │   ├── sw.js             # retires the service worker of earlier PWA builds
│       │   └── icons/            # favicon (SVG, 192px) + apple-touch icon
│       └── src/
│           ├── main.tsx          # initMsal() (finishes redirect sign-in), then MsalProvider + App
│           ├── app/              # App (providers, router, roster gate)
│           ├── components/
│           │   ├── ui/           # button, badge, card, form, ResponsiveDialog (Radix dialog / vaul drawer), avatar-stack
│           │   ├── layout/       # AppShell: bottom nav (<768px), collapsible sidebar (≥768px)
│           │   ├── calendar/     # CalendarView (FullCalendar, lazy), AgendaView (week ribbon + swipe)
│           │   ├── shifts/       # ShiftCard, CapacityBadge, SwapLockedBadge, ShiftDetails/ShiftForm/AutoAssign sheets
│           │   └── swaps/        # SwapRequestCard (accept / decline / cancel)
│           ├── features/         # schedule, my-shifts (+ SwapDrawer), swaps, summary, admin, auth, public (email links)
│           ├── hooks/            # useMediaQuery, useIsDesktop
│           ├── lib/              # api client, msal, auth (MSAL or e2e fake), queries, mutations, dates (pharmacy TZ)
│           └── styles/index.css  # Tailwind 4 theme tokens, 44px `tap` spacing
```

## Web app (Phase 4)

| Route            | Who      | What                                                                                                                                                       |
| ---------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/schedule`      | everyone | Calendar (Month/Week on desktop, Day on phones), agenda list, or planning grid matrix for batch assignment; filters by tag, pharmacist, mine, understaffed |
| `/my-shifts`     | everyone | Upcoming assignments, co-workers, Swap drawer (valid options only), "Swapped" badge, My swaps drawer with Cancel                                           |
| `/swaps`         | everyone | Received (Accept/Decline), Sent (Cancel), History                                                                                                          |
| `/summary`       | everyone | Seats filled/open per tag, own counts; admins also see every pharmacist's tag balance                                                                      |
| `/admin`         | ADMIN    | Personnel (table on desktop, cards on phones; add/edit/deactivate/delete; CSV/XLSX import with dry run) and shift tags                                     |
| `/swaps/respond` | anyone   | Email-link landing page: shows the request, changes it only when the button is pressed (no sign-in, token is the credential)                               |

Admins also get **New shift** (single or recurring), shift editing (this shift or this and later in the series),
staffing from the shift sheet, and **Auto-assign** (preview with the resulting balance, then confirm).

- **Responsive rules**: below 768px the app uses a bottom tab bar, the agenda list by default, and bottom
  sheets (vaul) for every dialog; at 768px and up it uses a collapsible sidebar, the calendar grid and
  centred dialogs. Every interactive element is at least 44×44px; inputs use 16px text on phones so iOS
  doesn't zoom.
- **Time zone**: all dates are shown and picked in `VITE_APP_TIMEZONE` (must equal the API's
  `APP_TIMEZONE`), so a phone set to another zone still shows 08:00–16:00 for the Morning Shift.
- **Sign-in**: MSAL redirect flow on phones and tablets (popups are unreliable there), popup with
  redirect fallback on desktop. Tokens are cached in localStorage and refreshed silently.
- **Data**: TanStack Query; every mutation refreshes shifts, my assignments, swaps and the summary.
- **Local end-to-end mode**: `vite --mode e2e` replaces MSAL with a fake sign-in that only a test API
  harness (using `createApp({ verifyToken })` with test tokens) accepts. Production builds never include it.

## Data model

See `apps/api/prisma/schema.prisma`. The `Shift` slot (time window +
`requiredStaffCount`) is separate from `ShiftAssignment` (one pharmacist in one
seat). Times are `timestamptz`; `ShiftTag` default times are wall-clock
`"HH:MM"` in `APP_TIMEZONE`.

| Rule                                                                                       | API                                             | Database                                                                                                          |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Pharmacist at most once per shift                                                          | checked                                         | `@@unique([shiftId, userId])`                                                                                     |
| Seats ≤ `requiredStaffCount`                                                               | checked                                         | trigger, row-locks the shift                                                                                      |
| Headcount not lowered below assigned                                                       | checked                                         | trigger                                                                                                           |
| No overlapping shifts per pharmacist                                                       | checked                                         | deferred constraint trigger + advisory lock                                                                       |
| Monthly swap limit per person (`SWAP_MAX_PER_PERSON`, default 5)                           | 400 _"<name> has used all N swaps this month"_  | API counts ACCEPTED requests this month, on create and on accept; the options list leaves out people at the limit |
| One PENDING request per assignment                                                         | checked on both sides                           | partial unique indexes per side                                                                                   |
| Token only while PENDING; `cancelledAt` iff CANCELLED; `respondedAt` iff ACCEPTED/DECLINED | set together                                    | CHECK constraints                                                                                                 |
| 24-hour rule                                                                               | checked at create and in the accept transaction | `expiresAt` + expiry job                                                                                          |
| `endTime > startTime`, headcount ≥ 1, `#RRGGBB`, `HH:MM`                                   | zod                                             | CHECK constraints                                                                                                 |

Database errors raised by these rules use SQLSTATE `23514`/`23505`; the API's
error handler maps them to 400/409 responses.

### Mail token vault and audit log

`UserOAuthToken` (one row per user, cascade-deleted with them) holds the Entra
ID refresh token used to send mail as that pharmacist through Microsoft Graph.
It is kept off `User` so no user query can select it.
`EmailNotificationLog` records every outbound email: type, sender (on whose
behalf), recipient, subject, provider (`GRAPH_API_DELEGATED`, `GRAPH_API_APP`,
`SMTP_FALLBACK`), delivery status, attempts, provider message id and error.

Refresh tokens are sealed by `apps/api/src/lib/crypto.service.ts`:

- AES-256-GCM via `node:crypto`, keyed by `TOKEN_ENCRYPTION_KEY_HEX` (64 hex
  characters, required; the API refuses to start without a usable key).
- A fresh random 12-byte IV for every write; the 16-byte tag length is pinned
  on decrypt so truncated tags are rejected.
- The owning `userId` is bound as additional authenticated data, so an
  envelope copied onto another user's row fails to decrypt.
- Decryption failures raise `SecretDecryptionError` with a fixed message.

| Rule                                                            | Database                              |
| --------------------------------------------------------------- | ------------------------------------- |
| IV is 12 bytes hex, tag 16 bytes hex, ciphertext base64         | CHECK constraints                     |
| No IV shared between rows                                       | unique index on `iv`                  |
| A new ciphertext on UPDATE comes with a new IV                  | trigger                               |
| `revocationReason` and `revokedAt` set exactly when revoked     | CHECK constraint                      |
| One log row per logical message                                 | unique `idempotencyKey` (SHA-256)     |
| Delegated Graph mail names its sender; log survives user delete | insert trigger + `ON DELETE SET NULL` |
| `attempts ≥ 1`; FAILED rows carry `errorMessage`                | CHECK constraints                     |

## Fair auto-assignment

For a date range: load active `PHARMACY` users and their assignments in the
range, tallied per tag and in total. Walk open seats chronologically; for each,
drop candidates already on the shift or holding an overlapping assignment, then
sort by (count for this shift's tag ↑, total in range ↑, round-robin rotation
seeded per period). Take the first, update the in-memory tallies, and write all
assignments in one `prisma.$transaction`. Seats with no eligible candidate are
reported back as unfilled rather than silently skipped.

- The engine is a pure function (`modules/scheduler/fairAssign.ts`) with its
  own unit tests; the service only loads data and saves the picks.
- Shifts that already started are left alone; their assignments still count
  toward fairness.
- Assignments just outside the period still block overlaps but don't count
  toward the period's tallies.
- `minRestHours` (default 0) adds a required gap between a person's shifts, for
  example 8 to stop back-to-back Morning + Evening doubles.
- The period's shifts are row-locked and a global advisory lock serialises
  runs, so manual edits and a second run can't interleave. `dryRun` previews
  the result without saving; `notify` emails each person one summary.

## Delivery phases

1. **Architecture, app setup, schema** (done). The app was first an installable PWA; it is now a plain web app
2. **Backend core and auth** (done): Entra ID middleware, RBAC, Personnel CRUD + import
3. **Shift engine, fair scheduler, swap engine, emails, cron** (done)
4. **Mobile-first frontend** (done): see [Web app](#web-app-phase-4)

Email migration to Microsoft Graph (delegated sending with an SMTP/app-only
fallback):

1. **Token vault, AES-256-GCM crypto engine, schema** (done)
2. **Token lifecycle and MSAL adapter** (done): `emails/tokenVault.service.ts`, `emails/msalMail.adapter.ts`
3. **Unified email service, provider routing, audit logging** (done): `emails/EmailService.ts`, `emails/providers.ts`, `emails/retry.ts`
4. **Responsive templates, consent flow, swap and reminder integration** (done)
