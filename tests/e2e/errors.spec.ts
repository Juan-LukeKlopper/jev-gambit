/**
 * What the interface does when the server fails.
 *
 * The failures are injected at the network boundary, because that is where
 * they happen: the server answers with a status the browser has to survive.
 * The application's own backend is not mocked — the requests really are
 * made, and the injected response is the only thing that changes.
 */

import { expect, test } from './support/fixtures.js';
import { clickSquare, startGame } from './support/app.js';

test.describe('a provider timeout', () => {
  test.use({ allowConsoleErrors: true });

  test('shows a readable error and a retry control, and the retry succeeds', async ({ page }) => {
    let failed = false;
    await page.route('**/api/move', async (route) => {
      if (failed) {
        await route.continue();
        return;
      }
      failed = true;
      await route.fulfill({
        status: 504,
        contentType: 'application/json',
        body: JSON.stringify({
          contractVersion: 1,
          error: {
            code: 'provider-timeout',
            message: 'The model provider did not answer in time.',
            requestId: 'e2e-504',
          },
        }),
      });
    });

    await startGame(page);

    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');

    // The failure is shown, in words, with a way out.
    const errorBox = page.locator('#error-box');
    await expect(errorBox).toBeVisible();
    await expect(page.locator('#error-text')).not.toBeEmpty();
    await expect(page.locator('#retry-button')).toBeVisible();

    // The retry succeeds, and the move is played exactly once.
    await page.locator('#retry-button').click();

    await expect(errorBox).toBeHidden();
    await expect(page.locator('#history-list')).toContainText('e4');
    await expect(page.locator('#history-list li.history__row')).toHaveCount(1);
  });
});

test.describe('a server failure', () => {
  test.use({ allowConsoleErrors: true });

  test('shows a readable error', async ({ page }) => {
    await page.route('**/api/game', async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          contractVersion: 1,
          error: {
            code: 'internal-error',
            message: 'Something went wrong. Please try again.',
            requestId: 'e2e-500',
          },
        }),
      });
    });

    await page.goto('/');
    await expect(page.locator('#landing-options input[type="radio"]').first()).toBeVisible();
    // The demo option never needs a key, so Play becomes enabled.
    await page.locator('#landing-options input[type="radio"]').last().check();
    await expect(page.locator('#play-button')).toBeEnabled();
    await page.locator('#play-button').click();

    // The landing screen stays, and says what went wrong.
    await expect(page.locator('#landing')).toBeVisible();
    await expect(page.locator('#landing-note')).not.toBeEmpty();
    await expect(page.locator('#landing-note')).toContainText(/went wrong|try again/i);
  });
});

test.describe('a duplicate submission', () => {
  test.use({ allowConsoleErrors: true });

  test('does not produce two moves', async ({ page }) => {
    let moves = 0;
    await page.route('**/api/move', async (route) => {
      if (route.request().method() === 'POST') {
        moves += 1;
        // Slow the answer down, so a second click has time to arrive.
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      }
      await route.continue();
    });

    await startGame(page);

    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');
    // The board is locked while the request is in flight, so a second click
    // on the same square must not start a second move.
    await clickSquare(page, 'e4');
    await clickSquare(page, 'e4');

    await expect(page.locator('#history-list')).toContainText('e4');
    await expect(page.locator('#history-list li.history__row')).toHaveCount(1);
    expect(moves).toBe(1);
  });
});
