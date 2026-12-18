/**
 * The visitor's own credential, and the deployment's own limits.
 *
 * A bring-your-own key is a secret the browser holds for the length of the
 * page. These tests check the promises the product makes about it: it is
 * never in a URL, never in storage, never in the console, never in an
 * error message and never in the shipped bundle.
 *
 * The rest of the file is about the limits the deployment enforces: the
 * origin restriction, the size of a request, the refusal to spend the
 * owner's allowance without authorisation, and the request budget.
 */

import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, test } from './support/fixtures.js';
import type { Page } from '@playwright/test';
import {
  clickSquare,
  openApp,
  readProviderOptions,
  selectOption,
  watchSessionTokens,
} from './support/app.js';

/**
 * The key the test uses.
 *
 * It is distinctive, so a scan of the bundle cannot miss it, and it is
 * worthless: it is not a credential for anything.
 */
const TEST_KEY = 'e2e-secret-key-4f8c1a97-not-a-real-credential';

/** The built web app, as it is served. */
const DIST = fileURLToPath(new URL('../../apps/web/dist/', import.meta.url));

/** Choose the bring-your-own-key option for a provider and offer the key. */
async function offerKey(page: Page, provider: string): Promise<void> {
  await openApp(page);
  const options = await readProviderOptions(page);
  const option = options.find((candidate) => candidate.id === `byok:${provider}`);
  expect(
    option,
    `the deployment does not offer a bring-your-own-key option for ${provider}`,
  ).toBeDefined();
  await selectOption(page, option?.id ?? '');
  await page.locator('#landing-api-key').fill(TEST_KEY);
  await page.locator('#landing-byok button[type="submit"]').click();
}

/** Every file of the built web app. */
async function distFiles(): Promise<readonly string[]> {
  const found: string[] = [];
  const walk = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(path);
      } else {
        found.push(path);
      }
    }
  };
  await walk(DIST);
  return found;
}

test.describe("a visitor's own key", () => {
  test.describe.configure({ timeout: 90_000 });
  // The provider is asked to answer with a key that is wrong, and the
  // browser logs the refusal.
  test.use({ allowConsoleErrors: true });

  test('never appears in a URL', async ({ page }) => {
    const urls: string[] = [];
    page.on('request', (request) => {
      urls.push(request.url());
    });

    await offerKey(page, 'jev');
    await page.locator('#play-button').click();
    await expect(page.locator('#game')).toBeVisible();

    expect(page.url()).not.toContain(TEST_KEY);
    for (const url of urls) {
      expect(url, `the key was in the URL ${url}`).not.toContain(TEST_KEY);
    }
  });

  test('never appears in the storage of the browser', async ({ page }) => {
    await offerKey(page, 'jev');
    await page.locator('#play-button').click();
    await expect(page.locator('#game')).toBeVisible();

    const stored = await page.evaluate(() => ({
      local: Object.entries(window.localStorage),
      session: Object.entries(window.sessionStorage),
    }));

    for (const [key, value] of [...stored.local, ...stored.session]) {
      expect(value, `the key was in the ${key} entry of the storage`).not.toContain(TEST_KEY);
    }
  });

  test('never appears in the console', async ({ page }) => {
    const messages: string[] = [];
    page.on('console', (message) => {
      messages.push(message.text());
    });
    page.on('pageerror', (error) => {
      messages.push(error.message);
    });

    await offerKey(page, 'jev');
    await page.locator('#play-button').click();
    await expect(page.locator('#game')).toBeVisible();
    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');

    for (const message of messages) {
      expect(message, 'the key was written to the console').not.toContain(TEST_KEY);
    }
  });

  test('never appears in an error message', async ({ page }) => {
    await offerKey(page, 'jev');
    await page.locator('#play-button').click();
    await expect(page.locator('#game')).toBeVisible();

    // The provider is asked to answer with a key that is wrong.
    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');

    await expect(page.locator('#error-box')).toBeVisible({ timeout: 30_000 });
    const message = (await page.locator('#error-text').textContent()) ?? '';
    expect(message, 'the interface said nothing about the failure').not.toBe('');
    expect(message, 'the key was in the error message').not.toContain(TEST_KEY);

    // The failure is told to the player, in words: the request was
    // refused, and the interface says so rather than going quiet.
    expect(message).toMatch(/refused|unavailable|key|credential|provider|demo/i);
  });

  test('never appears in the bundle that is shipped', async () => {
    const files = await distFiles();
    expect(files.length, 'the built web app was not found').toBeGreaterThan(0);

    for (const file of files) {
      if (file.endsWith('.map')) {
        continue;
      }
      const content = await readFile(file, 'utf8');
      expect(content, `the key was in the shipped file ${file}`).not.toContain(TEST_KEY);
    }
  });

  test('is refused by the provider, and the refusal does not echo it', async ({ page }) => {
    const session = watchSessionTokens(page);
    await offerKey(page, 'jev');
    await page.locator('#play-button').click();
    await expect(page.locator('#game')).toBeVisible();

    const refused = await page.request.post('/api/move', {
      data: {
        gameId: session.gameId(),
        branchId: 'main',
        sessionToken: session.tokenFor('main'),
        move: { from: 'e2', to: 'e4' },
        idempotencyKey: 'e2e-wrong-credential-01',
        credential: { provider: 'jev', apiKey: TEST_KEY },
      },
    });

    expect(refused.status(), 'the wrong credential was accepted').not.toBe(200);
    const body = await refused.text();
    expect(body, 'the server echoed the credential back').not.toContain(TEST_KEY);
    expect(body, 'the server said nothing about the failure').not.toBe('');
  });
});

test.describe('the deployment', () => {
  test('serves the security headers on the page and on API responses', async ({ page }) => {
    const root = await page.request.get('/');
    expect(root.status()).toBe(200);
    const rootHeaders = root.headers();
    expect(rootHeaders['content-security-policy']).toContain("default-src 'none'");
    expect(rootHeaders['content-security-policy']).toContain("script-src 'self'");
    expect(rootHeaders['x-content-type-options']).toBe('nosniff');
    expect(rootHeaders['x-frame-options']).toBe('DENY');
    expect(rootHeaders['referrer-policy']).toBe('no-referrer');

    // A fingerprinted asset is served by the static-assets layer too.
    const assetPath = await root.text().then((html) => {
      const match = /(?:src|href)="(\/assets\/[^"]+)"/.exec(html);
      return match?.[1] ?? null;
    });
    expect(assetPath, 'the page did not reference a built asset').not.toBeNull();
    const asset = await page.request.get(assetPath ?? '/favicon.svg');
    expect(asset.headers()['content-security-policy']).toContain("default-src 'none'");
    expect(asset.headers()['x-content-type-options']).toBe('nosniff');
    expect(asset.headers()['x-frame-options']).toBe('DENY');

    const api = await page.request.get('/api/providers');
    expect(api.headers()['content-security-policy']).toContain("default-src 'none'");
    expect(api.headers()['x-content-type-options']).toBe('nosniff');
    expect(rootHeaders['content-security-policy']).toBe(api.headers()['content-security-policy']);
  });

  test('refuses a request from another origin', async ({ page }) => {
    await page.goto('/');

    const response = await page.request.post('/api/game', {
      headers: { origin: 'http://another.example' },
      data: { provider: 'mock', humanColor: 'white' },
    });

    expect(response.status()).toBe(403);
  });

  test('refuses a request that is too large', async ({ page }) => {
    await page.goto('/');

    const response = await page.request.post('/api/game', {
      data: {
        provider: 'mock',
        humanColor: 'white',
        padding: 'x'.repeat(64 * 1024),
      },
    });

    expect(response.status()).toBe(413);
  });

  test('does not spend the owner’s allowance without authorisation', async ({ page }) => {
    await page.goto('/');

    // A game against a billable provider, with no credential of the
    // visitor's and no credential of the deployment's: the request would
    // spend the owner's allowance, so it must be refused.
    const created = await page.request.post('/api/game', {
      data: { provider: 'jev', humanColor: 'white' },
    });
    expect(created.status(), 'the game could not be created').toBe(200);
    const game = (await created.json()) as {
      gameId: string;
      branchId: string;
      sessionToken: string;
    };

    const moved = await page.request.post('/api/move', {
      data: {
        gameId: game.gameId,
        branchId: game.branchId,
        sessionToken: game.sessionToken,
        move: { from: 'e2', to: 'e4' },
        idempotencyKey: 'e2e-sponsored-inference-01',
      },
    });

    expect(moved.status(), 'the model was called without authorisation').not.toBe(200);
    const body = (await moved.json()) as { error?: { message?: string } };
    expect(body.error?.message ?? '').toMatch(/does not pay|inference/i);
  });

  test('enforces the request budget', async ({ page }) => {
    await page.goto('/');

    // The deployment allows a visitor a limited number of unfinished games.
    // The one after the limit is refused.
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const response = await page.request.post('/api/game', {
        data: { provider: 'mock', humanColor: 'white' },
      });
      statuses.push(response.status());
      if (response.status() !== 200) {
        break;
      }
    }

    expect(statuses.at(-1), 'the budget was never enforced').not.toBe(200);
    expect(statuses.at(-1)).toBe(429);
  });
});
