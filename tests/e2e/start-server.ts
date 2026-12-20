/**
 * A local origin for the end-to-end suite.
 *
 * This is the same thing `scripts/e2e-server.sh` does - build the web app,
 * serve the built assets and the API from one origin with `wrangler dev` -
 * with one addition: it also passes a **test-only** `STATE_SIGNING_KEY`.
 *
 * The key is a secret in production and is deliberately absent from every
 * test environment, but the Worker refuses to mint session tokens without
 * one, so the server cannot start without it. The value below is used by
 * this script and by the Vitest projects and by nothing else; it is not a
 * credential for anything and grants access to nothing.
 *
 *     node tests/e2e/start-server.ts [--port 8788] [--no-build]
 *
 * The Playwright configuration does **not** start a server: CI starts
 * `scripts/e2e-server.sh` and passes `E2E_BASE_URL`. This script is for
 * running the suite locally.
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/** The port the origin is served on. */
let port = Number(process.env.E2E_PORT ?? 8788);

/** The address the origin is bound to. */
const HOST = process.env.E2E_HOST ?? '127.0.0.1';

/**
 * The test-only session-signing key.
 *
 * The same value is used by the Vitest projects' Miniflare bindings.
 */
const STATE_SIGNING_KEY =
  process.env.E2E_STATE_SIGNING_KEY ??
  'd701e8128c8a8ca5271517b8e284d5227d59346b55366822070c052aedd31522';

/** The repository root. */
const ROOT = resolve(import.meta.dirname, '..', '..');

/** Whether the web app should be built first. */
let build = true;

const arguments_ = process.argv.slice(2);
for (let index = 0; index < arguments_.length; index += 1) {
  const argument = arguments_[index];
  if (argument === '--no-build') {
    build = false;
  } else if (argument === '--port') {
    const value = arguments_[index + 1];
    if (value === undefined) {
      throw new Error('--port needs a value');
    }
    port = Number(value);
    index += 1;
  }
}

const ORIGIN = `http://${HOST}:${port}`;

/** Wait until the origin answers with a successful status. */
async function waitForOrigin(timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastStatus = 0;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${ORIGIN}/`, { redirect: 'manual' });
      lastStatus = response.status;
      if (response.status >= 200 && response.status < 400) {
        return;
      }
    } catch {
      lastStatus = 0;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
  }
  throw new Error(`${ORIGIN} did not answer within ${timeoutMs}ms (last status ${lastStatus})`);
}

/** Build the web app. */
async function buildWebApp(): Promise<void> {
  await new Promise<void>((resolveBuild, rejectBuild) => {
    const build = spawn('pnpm', ['--filter', '@jevs-gambit/web', 'build'], {
      cwd: ROOT,
      stdio: 'inherit',
    });
    build.on('error', rejectBuild);
    build.on('exit', (code) => {
      if (code === 0) {
        resolveBuild();
      } else {
        rejectBuild(new Error(`the web build failed with status ${String(code)}`));
      }
    });
  });
}

async function main(): Promise<void> {
  if (build) {
    console.info('Building the web app...');
    await buildWebApp();
  }

  if (!existsSync(resolve(ROOT, 'apps/web/dist/index.html'))) {
    throw new Error('apps/web/dist/index.html is missing; the web app did not build.');
  }

  // Keep the end-to-end suite's Durable Object state out of the developer
  // state under worker/.wrangler. Hundreds of test games would otherwise
  // bloat that state and make the local dev server slow to restart.
  const stateDir = mkdtempSync(join(tmpdir(), 'jevs-gambit-e2e-state-'));
  const cleanupState = (): void => {
    try {
      rmSync(stateDir, { recursive: true, force: true });
    } catch {
      // Temporary state is best-effort cleanup only.
    }
  };

  console.info(`Starting the single origin on ${ORIGIN}...`);
  const server = spawn(
    'pnpm',
    [
      '--filter',
      '@jevs-gambit/worker',
      'exec',
      'wrangler',
      'dev',
      '--config',
      resolve(ROOT, 'worker/wrangler.jsonc'),
      '--port',
      String(port),
      '--ip',
      HOST,
      '--persist-to',
      stateDir,
      '--var',
      `STATE_SIGNING_KEY:${STATE_SIGNING_KEY}`,
    ],
    { cwd: ROOT, stdio: 'inherit' },
  );

  server.once('exit', cleanupState);
  const stop = (): void => {
    server.kill('SIGTERM');
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  process.on('exit', cleanupState);

  try {
    await waitForOrigin(120_000);
  } catch (error: unknown) {
    stop();
    throw error;
  }

  console.info(`E2E_BASE_URL=${ORIGIN}`);
  console.info('The end-to-end suite can now be run against this origin.');
}

await main();
