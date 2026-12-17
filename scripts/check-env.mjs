// Sanity-checks .env for hosting panels without a shell (Plesk "Run script").
// Never prints secrets: only host, port, database name and what is wrong.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const envPath = fileURLToPath(new URL('../.env', import.meta.url));
if (!existsSync(envPath)) {
  console.error(`✗ ${envPath} not found. Create it in File Manager (copy .env.example).`);
  process.exit(1);
}
const line = readFileSync(envPath, 'utf8')
  .split(/\r?\n/)
  .find((l) => /^\s*DATABASE_URL\s*=/.test(l));
if (!line) {
  console.error('✗ DATABASE_URL is missing from .env');
  process.exit(1);
}
const raw = line
  .replace(/^\s*DATABASE_URL\s*=\s*/, '')
  .replace(/^(["'])(.*)\1$/, '$2')
  .trim();

const m = /^([a-z]+):\/\/(.*)$/i.exec(raw);
if (!m) {
  console.error('✗ DATABASE_URL must look like mysql://user:password@host:3306/dbname');
  process.exit(1);
}
const rest = m[2];
const at = rest.lastIndexOf('@');
const userInfo = at >= 0 ? rest.slice(0, at) : '';
const hostPart = at >= 0 ? rest.slice(at + 1) : rest;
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
