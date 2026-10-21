import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { defineConfig } from 'vitest/config';

/**
 * The `live` project: tests that make real, billable provider calls.
 *
 * These are NOT part of `pnpm check` and NOT part of any release gate. They
 * are skipped entirely unless the relevant credential is present, so a
 * contributor without keys gets a clean, honest skip rather than a failure
 * or a silent pass.
 *
 * Credentials are read from the repository `.env` file (git-ignored) and
 * injected as environment variables. They are never written to a test report,
 * a snapshot, or a log.
 */

/**
 * Read the `.env` file without pulling in a dependency.
 *
 * Only the subset of the dotenv format this project uses is supported:
 * `KEY=value` lines, optional `export` prefix, optional surrounding quotes,
 * and `#` comments.
 */
function readDotEnv(path: string): Record<string, string> {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return {};
  }

  const values: Record<string, string> = {};
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) {
      continue;
    }
    const withoutExport = line.startsWith('export ') ? line.slice(7).trim() : line;
    const separator = withoutExport.indexOf('=');
    if (separator <= 0) {
      continue;
    }
    const key = withoutExport.slice(0, separator).trim();
    let value = withoutExport.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

const dotEnv = readDotEnv(resolve(process.cwd(), '.env'));

export default defineConfig({
  test: {
    name: 'live',
    environment: 'node',
    include: ['tests/live/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 30_000,
    env: {
      TYPESAFE_API_KEY: dotEnv['JEV_API_KEY'] ?? dotEnv['TYPESAFE_API_KEY'] ?? '',
      TYPESAFE_MODEL: dotEnv['TYPESAFE_MODEL'] ?? 'jev-latest',
      OPENAI_API_KEY: dotEnv['OPENAI_API_KEY'] ?? '',
      OPENAI_MODEL: dotEnv['OPENAI_MODEL'] ?? 'gpt-6-luna',
      CLOUDFLARE_API_TOKEN: dotEnv['CLOUDFLARE_API_TOKEN'] ?? '',
      CLOUDFLARE_ACCOUNT_ID: dotEnv['CLOUDFLARE_ACCOUNT_ID'] ?? '',
    },
  },
});
