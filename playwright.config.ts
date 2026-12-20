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
 *
 * ## The browsers
 *
 * The matrix covers the three rendering engines and the viewport classes the
 * product actually has to work in:
 *
 *   chromium / firefox / webkit - the desktop view of the board
 *   mobile                      - a representative phone, touch enabled
 *   mobile-small                - the narrowest phone the board must fit
 *   tablet                      - a tablet-sized viewport, touch enabled
 *
 * The viewport projects are **Chromium only**, because Playwright's
 * `isMobile` option is a Chromium feature and Firefox and WebKit reject it.
 * The *engine* coverage comes from the three desktop projects; the *viewport*
 * coverage comes from the three Chromium projects. That is why both sets
 * exist rather than a cross product of engines and viewports.
 *
 * To narrow the run, set `E2E_BROWSERS` to a comma-separated list:
 *
 *     E2E_BROWSERS=chromium pnpm test:e2e
 *     E2E_BROWSERS=chromium,firefox,webkit pnpm test:e2e
 *
 * A bare `pnpm test:e2e` runs the **full** matrix, because the release gate
 * requires every engine to pass.
 */
const BASE_URL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8788';

/**
 * The engines to run.
 *
 * The default is the full matrix. The names map onto the desktop projects
 * below; the viewport projects follow whichever engine is present, so a
 * narrowed run still exercises a phone.
 */
const ENGINES = (process.env.E2E_BROWSERS ?? 'chromium,firefox,webkit')
  .split(',')
  .map((name) => name.trim())
  .filter((name) => name.length > 0);

/** The narrowest viewport the board has to fit into. */
const SMALL_PHONE = { width: 360, height: 640 };

/** A representative modern phone. */
const PHONE = { width: 393, height: 852 };

/** A tablet-sized viewport. */
const TABLET = { width: 834, height: 1112 };

/** The projects for the engines and viewports that were asked for. */
function projects(): ReturnType<typeof defineConfig>['projects'] {
  const wanted: NonNullable<ReturnType<typeof defineConfig>['projects']> = [];

  if (ENGINES.includes('chromium')) {
    wanted.push({ name: 'chromium', use: { ...devices['Desktop Chrome'] } });
  }
  if (ENGINES.includes('firefox')) {
    wanted.push({ name: 'firefox', use: { ...devices['Desktop Firefox'] } });
  }
  if (ENGINES.includes('webkit')) {
    wanted.push({ name: 'webkit', use: { ...devices['Desktop Safari'] } });
  }

  // The viewport projects are Chromium-only, and they run when Chromium is in
  // the matrix. They exist so that the board is exercised at the sizes a
  // phone and a tablet actually give it, with touch enabled.
  if (ENGINES.includes('chromium')) {
    wanted.push({
      name: 'mobile',
      use: {
        ...devices['Desktop Chrome'],
        viewport: PHONE,
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 2,
      },
    });
    wanted.push({
      name: 'mobile-small',
      use: {
        ...devices['Desktop Chrome'],
        viewport: SMALL_PHONE,
        hasTouch: true,
        isMobile: true,
        deviceScaleFactor: 2,
      },
    });
    wanted.push({
      name: 'tablet',
      use: {
        ...devices['Desktop Chrome'],
        viewport: TABLET,
        hasTouch: true,
        deviceScaleFactor: 2,
      },
    });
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
