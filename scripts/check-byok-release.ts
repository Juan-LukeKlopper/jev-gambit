/**
 * BYOK-only release guard.
 *
 * The public deployment is bring-your-own-key only: the release pipeline
 * deploys no model-provider credential, never enables owner-sponsored
 * inference, and runs the BYOK-only smoke gate against staging and
 * production after each deploy. This script asserts those properties
 * instead of trusting a comment in a workflow file.
 *
 * It checks:
 *
 *   1. `.github/workflows/release.yml` only references the deployment
 *      secrets it needs (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`,
 *      `STATE_SIGNING_KEY`), never names a provider credential or the
 *      sponsored-inference switch in active YAML, passes only
 *      `STATE_SIGNING_KEY` through Wrangler's `--secrets-file`, and arms
 *      `SMOKE_REQUIRE_BYOK_ONLY` for both deploy jobs.
 *   2. `worker/wrangler.jsonc` has no credential or sponsored-inference
 *      variable in `vars`.
 *   3. `.env.example` defaults `SPONSORED_INFERENCE_ENABLED` to off and
 *      contains no active credential assignment.
 *   4. The browser source never names a server-only credential or
 *      environment variable.
 *
 * USAGE
 *   node scripts/check-byok-release.ts
 *
 * Requires Node 22.18 or newer (native TypeScript execution).
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..');

const RELEASE_WORKFLOW = join(REPO_ROOT, '.github', 'workflows', 'release.yml');
const WRANGLER_CONFIG = join(REPO_ROOT, 'worker', 'wrangler.jsonc');
const ENV_EXAMPLE = join(REPO_ROOT, '.env.example');
const SMOKE_SCRIPT = join(REPO_ROOT, 'scripts', 'smoke-test.sh');
const WEB_SOURCE = join(REPO_ROOT, 'apps', 'web', 'src');
const WEB_HTML = join(REPO_ROOT, 'apps', 'web', 'index.html');

/** Secrets the release workflow is allowed to read. */
const ALLOWED_RELEASE_SECRETS = new Set([
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID',
  'STATE_SIGNING_KEY',
]);

/** Names that must never appear in active release configuration. */
const FORBIDDEN_RELEASE_NAMES = [
  'TYPESAFE_API_KEY',
  'TYPESAFE_MODEL',
  'OPENAI_API_KEY',
  'OPENAI_MODEL',
  'JEV_API_KEY',
  'SPONSORED_INFERENCE_ENABLED',
];

/** Credential names that must never appear in active `.env.example` or browser code. */
const PROVIDER_CREDENTIAL_NAMES = [
  'TYPESAFE_API_KEY',
  'TYPESAFE_MODEL',
  'OPENAI_API_KEY',
  'OPENAI_MODEL',
  'JEV_API_KEY',
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID',
];

/** Server-only signing material that must never reach the browser bundle. */
const SERVER_SECRET_NAMES = [
  'STATE_SIGNING_KEY',
  'STATE_SIGNING_KEY_PREVIOUS',
  'SPONSORED_INFERENCE_ENABLED',
  ...PROVIDER_CREDENTIAL_NAMES,
];

const failures: string[] = [];

function fail(message: string): void {
  failures.push(message);
}

function read(path: string): string {
  if (!existsSync(path)) {
    fail(`missing ${relative(REPO_ROOT, path)}`);
    return '';
  }
  return readFileSync(path, 'utf8');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Counts non-overlapping occurrences of a literal in a string. */
function countLiteral(haystack: string, needle: string): number {
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index !== -1) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

/** Removes YAML/shell comment lines and trailing comments. */
function stripComments(source: string): string {
  return source
    .split('\n')
    .map((line) => {
      const trimmed = line.trimStart();
      if (trimmed.startsWith('#')) {
        return '';
      }
      return line.replace(/\s+#.*$/, '');
    })
    .join('\n');
}

/** Parses the small JSON-with-comments configuration Wrangler uses. */
function parseJsonc(source: string): unknown {
  const withoutBlockComments = source.replace(/\/\*[\s\S]*?\*\//g, '');
  const withoutLineComments = withoutBlockComments
    .split('\n')
    .map((line) => line.replace(/\s*\/\/.*$/, ''))
    .join('\n');
  const withoutTrailingCommas = withoutLineComments.replace(/,\s*([}\]])/g, '$1');
  return JSON.parse(withoutTrailingCommas) as unknown;
}

function checkReleaseWorkflow(): void {
  const source = read(RELEASE_WORKFLOW);
  if (source === '') {
    return;
  }
  const active = stripComments(source);

  for (const name of FORBIDDEN_RELEASE_NAMES) {
    if (new RegExp(`\\b${escapeRegExp(name)}\\b`).test(active)) {
      fail(`release.yml references ${name} outside a comment; the release must stay BYOK-only`);
    }
  }
  if (/\bwrangler\s+secret\s+put\b/.test(active)) {
    fail(
      'release.yml must not run `wrangler secret put`; deploy only STATE_SIGNING_KEY via --secrets-file',
    );
  }
  if (/(^|\s)--var(?:\s|=|$)/m.test(active)) {
    fail(
      'release.yml must not pass --var to wrangler deploy; non-secret vars belong in wrangler.jsonc',
    );
  }

  const referencedSecrets = new Set<string>();
  for (const match of active.matchAll(/\$\{\{\s*secrets\.([A-Z][A-Z0-9_]*)\s*\}\}/g)) {
    const name = match[1];
    if (name !== undefined) {
      referencedSecrets.add(name);
    }
  }
  for (const name of referencedSecrets) {
    if (!ALLOWED_RELEASE_SECRETS.has(name)) {
      fail(
        `release.yml reads unexpected secret ${name}; allowed: ${[...ALLOWED_RELEASE_SECRETS].join(', ')}`,
      );
    }
  }
  for (const name of ALLOWED_RELEASE_SECRETS) {
    if (!referencedSecrets.has(name)) {
      fail(`release.yml no longer references expected deployment secret ${name}`);
    }
  }

  const secretPayload =
    'JSON.stringify({ STATE_SIGNING_KEY: process.env.STATE_SIGNING_KEY ?? "" })';
  const payloadCount = countLiteral(active, secretPayload);
  if (payloadCount !== 2) {
    fail(
      `release.yml must write exactly STATE_SIGNING_KEY into --secrets-file for both deploy jobs (found ${payloadCount} payload writer(s))`,
    );
  }
  const secretsFileCount = countLiteral(active, '--secrets-file "$secrets_file"');
  if (secretsFileCount !== 2) {
    fail(
      `release.yml must pass --secrets-file to both deploy jobs (found ${secretsFileCount} occurrence(s))`,
    );
  }
  const smokeGateCount = countLiteral(active, "SMOKE_REQUIRE_BYOK_ONLY: '1'");
  if (smokeGateCount !== 2) {
    fail(
      `release.yml must arm SMOKE_REQUIRE_BYOK_ONLY for staging and production (found ${smokeGateCount} occurrence(s))`,
    );
  }
  const smokeCalls = countLiteral(active, 'bash scripts/smoke-test.sh');
  if (smokeCalls !== 2) {
    fail(`release.yml must smoke-test both staging and production (found ${smokeCalls} call(s))`);
  }

  const smoke = read(SMOKE_SCRIPT);
  if (
    smoke !== '' &&
    (!smoke.includes('--byok-only') || !smoke.includes('SMOKE_REQUIRE_BYOK_ONLY'))
  ) {
    fail('scripts/smoke-test.sh does not implement the --byok-only release gate');
  }
}

function checkWranglerConfig(): void {
  const source = read(WRANGLER_CONFIG);
  if (source === '') {
    return;
  }
  const stripped = stripComments(source);
  for (const name of FORBIDDEN_RELEASE_NAMES) {
    if (new RegExp(`\\b${escapeRegExp(name)}\\b`).test(stripped)) {
      fail(`worker/wrangler.jsonc mentions ${name}; the checked-in config must stay BYOK-only`);
    }
  }
  if (/\bCLOUDFLARE_API_TOKEN\b|\bCLOUDFLARE_ACCOUNT_ID\b/.test(stripped)) {
    fail('worker/wrangler.jsonc must not carry a Cloudflare account/token credential');
  }

  let config: unknown;
  try {
    config = parseJsonc(source);
  } catch (error: unknown) {
    fail(
      `worker/wrangler.jsonc could not be parsed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return;
  }
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    fail('worker/wrangler.jsonc is not a JSON object');
    return;
  }
  const vars = (config as Record<string, unknown>).vars;
  if (typeof vars !== 'object' || vars === null || Array.isArray(vars)) {
    fail('worker/wrangler.jsonc must declare a vars object');
    return;
  }
  const safeVarNames = new Set([
    'STATE_SIGNING_KEY_ID',
    'STATE_SIGNING_KEY_PREVIOUS_ID',
    'ALLOWED_ORIGINS',
  ]);
  for (const [name, value] of Object.entries(vars as Record<string, unknown>)) {
    if (typeof value !== 'string') {
      fail(`worker/wrangler.jsonc vars.${name} must be a plain string`);
      continue;
    }
    if (safeVarNames.has(name)) {
      continue;
    }
    if (/API_KEY|TOKEN|SECRET|PASSWORD|SPONSORED/i.test(name)) {
      fail(`worker/wrangler.jsonc vars.${name} looks like a credential or sponsorship flag`);
    } else {
      fail(
        `worker/wrangler.jsonc declares unexpected var ${name}; add it to the BYOK release guard if it is non-secret`,
      );
    }
  }
}

function checkEnvExample(): void {
  const source = read(ENV_EXAMPLE);
  if (source === '') {
    return;
  }
  const activeLines = source
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));

  for (const name of PROVIDER_CREDENTIAL_NAMES) {
    const active = activeLines.find((line) =>
      new RegExp(`^(?:export\\s+)?${escapeRegExp(name)}\\s*=`).test(line),
    );
    if (active !== undefined) {
      fail(
        `.env.example has an active ${name} assignment; provider credentials and sponsorship must stay commented off`,
      );
    }
  }

  const sponsored = activeLines.filter((line) =>
    /^(?:export\s+)?SPONSORED_INFERENCE_ENABLED\s*=/.test(line),
  );
  if (sponsored.length !== 1) {
    fail(
      `.env.example must declare SPONSORED_INFERENCE_ENABLED exactly once (found ${sponsored.length})`,
    );
    return;
  }
  const rawValue = sponsored[0]?.slice(sponsored[0].indexOf('=') + 1) ?? '';
  const value = rawValue
    .replace(/\s+#.*$/, '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .toLowerCase();
  if (!['false', '0', 'off', 'no'].includes(value)) {
    fail(
      `.env.example must default SPONSORED_INFERENCE_ENABLED to off (found ${value || 'empty'})`,
    );
  }
}

function checkBrowserSources(): void {
  const files: string[] = [];
  const collect = (directory: string): void => {
    for (const entry of readdirSync(directory)) {
      const full = join(directory, entry);
      if (statSync(full).isDirectory()) {
        collect(full);
      } else if (/\.(?:ts|tsx|js|jsx|html)$/.test(entry)) {
        files.push(full);
      }
    }
  };
  if (existsSync(WEB_SOURCE)) {
    collect(WEB_SOURCE);
  }
  if (existsSync(WEB_HTML)) {
    files.push(WEB_HTML);
  }
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    for (const name of SERVER_SECRET_NAMES) {
      if (new RegExp(`\\b${escapeRegExp(name)}\\b`).test(source)) {
        fail(
          `browser file ${relative(REPO_ROOT, file)} names server-only setting ${name}; credentials must stay in the Worker`,
        );
      }
    }
  }
}

checkReleaseWorkflow();
checkWranglerConfig();
checkEnvExample();
checkBrowserSources();

if (failures.length > 0) {
  console.error('BYOK release guard failed:');
  for (const message of failures) {
    console.error(`  - ${message}`);
  }
  process.exitCode = 1;
} else {
  console.log('BYOK release guard passed:');
  console.log(
    '  - release.yml deploys only STATE_SIGNING_KEY, reads only deployment secrets, and arms --byok-only smoke checks',
  );
  console.log('  - worker/wrangler.jsonc has no credentials or sponsored-inference variable');
  console.log('  - .env.example keeps sponsored inference off and provider credentials inactive');
  console.log('  - browser source names no server-only credential or signing variable');
}
