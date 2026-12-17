/* global process, console, URL */
// Sanity-checks .env for hosting panels without a shell (Plesk "Run script").
// Never prints secrets: only host, port, database name and what is wrong.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const envPath = fileURLToPath(new URL('../.env', import.meta.url));
// Same precedence as the app: variables already in the process environment
// (e.g. set in Plesk's Node.js panel) win over the .env file.
let raw = (process.env.DATABASE_URL ?? '').trim();
let source = 'process environment';
if (!raw && existsSync(envPath)) {
  const line = readFileSync(envPath, 'utf8')
    .split(/\r?\n/)
    .find((l) => /^\s*DATABASE_URL\s*=/.test(l));
  if (line) {
    raw = line
      .replace(/^\s*DATABASE_URL\s*=\s*/, '')
      .replace(/^(["'])(.*)\1$/, '$2')
      .trim();
    source = '.env';
  }
}
if (!raw) {
  console.error(
    '✗ DATABASE_URL is not set: neither in the Plesk Node.js panel (Custom environment variables) nor in .env',
  );
  process.exit(1);
}
console.log(`DATABASE_URL source: ${source}`);

const m = /^([a-z]+):\/\/(.*)$/i.exec(raw);
if (!m) {
  console.error('✗ DATABASE_URL must look like mysql://user:password@host:3306/dbname');
  process.exit(1);
}
const rest = m[2];
const at = rest.lastIndexOf('@');
const userInfo = at >= 0 ? rest.slice(0, at) : '';
const password = userInfo.includes(':') ? userInfo.slice(userInfo.indexOf(':') + 1) : '';
const bad = [...new Set(password.match(/[^A-Za-z0-9\-._~%]/g) ?? [])];
const problems = [];
if (bad.length) {
  problems.push(
    `password contains unencoded characters: ${bad.join(' ')}\n  Percent-encode them (e.g. @ → %40, : → %3A, / → %2F, # → %23, ? → %3F, % → %25, space → %20).`,
  );
}
let parsed;
try {
  parsed = new URL(raw);
} catch {
  problems.push('URL cannot be parsed (usually an unencoded character in the password).');
}
if (parsed) {
  console.log(
    `engine=${parsed.protocol.replace(':', '')} host=${parsed.hostname} port=${parsed.port || '(default)'} database=${parsed.pathname.slice(1)}`,
  );
  if (!/^(mysql|mariadb|postgres(ql)?):$/.test(parsed.protocol))
    problems.push('unsupported scheme');
  if (!parsed.pathname.slice(1)) problems.push('database name is missing after the host');
}
if (problems.length) {
  console.error('✗ DATABASE_URL problems:\n- ' + problems.join('\n- '));
  process.exit(1);
}
console.log('✓ DATABASE_URL looks valid');
