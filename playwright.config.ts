import { defineConfig, devices } from '@playwright/test';

/**
 * The end-to-end configuration.
 *
 * The suite runs against the **real** application: the built web app and the
 * real API, served from one origin by `wrangler dev`. Nothing in the
 * application's own backend is mocked.
 *
 * ## The server
 *
 * This configuration deliberately has **no `webServer` block**. The server is
 * owned by `scripts/e2e-server.sh`, which CI starts in the background and
 * waits for before running the suite. The base URL is read from the
 * environment:
 *
 *     E2E_BASE_URL=http://127.0.0.1:8788 pnpm test:e2e
 *
 * The default below is the port this repository's own tooling uses, so that
 * a local run works without any environment at all.
 */
const BASE_URL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8788';

/**
 * The browsers to run.
 *
 * Chromium is the default because it is the browser the repository's own
 * tooling installs. Firefox and WebKit are opt-in, because they need their
 * own browser binaries:
 *
 *     E2E_BROWSERS=chromium,firefox,webkit pnpm test:e2e
 */
const BROWSERS = (process.env.E2E_BROWSERS ?? 'chromium')
  .split(',')
  .map((name) => name.trim())
  .filter((name) => name.length > 0);

/** The projects for the browsers that were asked for. */
function projects(): ReturnType<typeof defineConfig>['projects'] {
  const wanted: NonNullable<ReturnType<typeof defineConfig>['projects']> = [];
  if (BROWSERS.includes('chromium')) {
    wanted.push({ name: 'chromium', use: { ...devices['Desktop Chrome'] } });
  }
  if (BROWSERS.includes('firefox')) {
    wanted.push({ name: 'firefox', use: { ...devices['Desktop Firefox'] } });
  }
  if (BROWSERS.includes('webkit')) {
    wanted.push({ name: 'webkit', use: { ...devices['Desktop Safari'] } });
  }
  return wanted;
}

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: /.*\.spec\.ts$/,
  /* The board is one shared piece of state per test; the suite is cheap. */
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [['github'], ['html', { open: 'never' }]]
    : [['list'], ['html', { open: 'never' }]],
  expect: {
    timeout: 15_000,
  },
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: projects(),
});
