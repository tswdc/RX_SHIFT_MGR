# Deploying on Plesk (no shell access)

Everything below uses only Plesk's **Node.js** panel (NPM install, Run script, Node version) and **File Manager**.
The API also serves the built web app, so one Node.js application covers the whole site.

## 1. Prerequisites

- Plesk with the Node.js extension, **Node 22** available (the repo contains `.node-version` = `22`).
- A MySQL 8 / MariaDB 10.6+ database created in Plesk (utf8mb4 / `utf8mb4_unicode_ci`), with its user and password.
- Upload (or Git-deploy) the repository to a folder such as `/httpdocs/rx` (the _application root_).

## 2. Configuration: `.env` file or Plesk environment variables

Settings can come from a `.env` file, from the panel's **Custom environment variables**, or both. Variables set in
the panel always win over `.env` (the app, Prisma and `db:seed` never overwrite variables that already exist).
`npm run env:check` prints which source `DATABASE_URL` came from. If it reports `DATABASE_URL is not set` while the panel
has it, your Plesk version does not pass the variables to **Run script**: put them in `.env` instead (the web build
also reads `VITE_*` from either place). Do not keep different values in both.

### Using a `.env` file (File Manager)

In the application root copy `.env.example` to `.env` and edit it. Set at least:

```
NODE_ENV=production
APP_BASE_URL=https://your-domain.example
DATABASE_URL=mysql://DBUSER:ENCODED_PASSWORD@localhost:3306/DBNAME
TOKEN_ENCRYPTION_KEY_HEX=<64 hex chars>
AZURE_AD_* / VITE_AZURE_AD_*   (Entra ID values)
VITE_AZURE_AD_REDIRECT_URI=https://your-domain.example/auth/callback
VITE_API_BASE_URL=/api
```

`VITE_*` values are compiled into the web bundle, so `.env` must be complete **before** the build step.
Generate `TOKEN_ENCRYPTION_KEY_HEX` anywhere with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
Never commit `.env` (it is git-ignored).

### Percent-encode the database password

`DATABASE_URL` is a URL. Special characters in the password must be percent-encoded, otherwise Prisma reports
`P1013: invalid port number`:

| char | `@`   | `:`   | `/`   | `#`   | `?`   | `%`   | space | `&`   | `+`   |
| ---- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- | ----- |
| code | `%40` | `%3A` | `%2F` | `%23` | `%3F` | `%25` | `%20` | `%26` | `%2B` |

Example: password `p@ss:w/rd` → `mysql://rx:p%40ss%3Aw%2Frd@localhost:3306/rx_shift_mgr`.
Use host `localhost` (or the DB host Plesk shows); MySQL is port 3306. The `npm run env:check` script validates the
URL without printing the password.

## 3. Node.js panel settings

| Setting                  | Value                                                                         |
| ------------------------ | ----------------------------------------------------------------------------- |
| Node.js version          | 22.x                                                                          |
| Application mode         | **development** while running NPM install / build (see note), then production |
| Application root         | the repo folder (the one containing `package.json` and `.env`)                |
| Document root            | `<app root>/apps/web/dist` (or leave default; the app serves files itself)    |
| Application startup file | `apps/api/dist/server.js`                                                     |

**Note:** in production mode Plesk may set `NODE_ENV=production`, so `npm install` skips devDependencies (Prisma
CLI, tsup, Vite are needed to build and migrate). Run the steps below in development mode, switch to production
afterwards.

## 4. Install, build, migrate

1. Click **NPM install**. (If it fails with `nodenv: node: command not found`, confirm Node 22 is selected in the panel
   and `.node-version` is present in the app root.)
2. **Run script → `plesk:release`**. This checks `.env`, builds API and web, and applies the MySQL migrations
   (`prisma migrate deploy`, which never prompts or resets data). Do **not** use `db:migrate` in production
   (`prisma migrate dev` is for development).
3. **Run script → `db:seed`** once, to create the baseline shift tags and the first admin (`SEED_ADMIN_EMAIL`).
   It is idempotent.
4. **Restart App** in the panel. Check `https://your-domain.example/api/health` returns `{"status":"ok"}`.

## 5. Updating

Upload new code, **NPM install** (only if dependencies changed), **Run script → `plesk:release`**, **Restart App**.

## Troubleshooting

- `P1013 invalid port number`: unencoded character in the password. Run `env:check`.
- `P1001 can't reach database`: wrong host/port; use the host shown in Plesk Databases.
- Blank page / 404 on `/`: `apps/web/dist` missing, so the build did not run. Re-run `plesk:release` and read its log.
- Entra sign-in loops: the SPA redirect URI in Entra must equal `VITE_AZURE_AD_REDIRECT_URI`; rebuild after editing `VITE_*`.
- Run only one app instance: the app runs reminder cron jobs in-process.
