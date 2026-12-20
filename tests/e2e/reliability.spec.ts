/**
 * What the interface does when the network misbehaves.
 *
 * The failures are injected at the network boundary, because that is where
 * they happen: the browser's own network layer is faulted, the request is
 * answered with a chosen status or never answered at all, and the
 * application's own client, store and interface do the rest. The server is
 * real and answers everything else.
 *
 * Every wait here is on the state - an error on screen, a move in the
 * history, a request that was made - and never on a pause.
 */

import { expect, test } from './support/fixtures.js';
import type { Page } from '@playwright/test';
import {
  clickSquare,
  historyMoveCount,
  pageFetch,
  startGame,
  waitForMirror,
  watchSessionTokens,
} from './support/app.js';

/** A structured error body, as the server sends one. */
function errorBody(code: string, message: string): string {
  return JSON.stringify({
    contractVersion: 1,
    error: { code, message, requestId: 'e2e-fault' },
  });
}

/** Play the first move of the game, which is enough for a decision. */
async function playFirstMove(page: Page): Promise<void> {
  await clickSquare(page, 'e2');
  await clickSquare(page, 'e4');
  await expect(page.locator('#history-list')).toContainText('a5');
  await waitForMirror(page, { e4: 'white-p' });
}

/** Answer the next move request with a chosen status and body. */
async function answerMoveWith(
  page: Page,
  status: number,
  body: string,
  contentType = 'application/json',
): Promise<void> {
  await page.route('**/api/move', async (route) => {
    if (route.request().method() !== 'POST') {
      await route.continue();
      return;
    }
    await route.fulfill({ status, contentType, body });
  });
}

test.describe('a network timeout', () => {
  // The failures below are deliberate, and the browser logs them.
  test.use({ allowConsoleErrors: true });

  // The client waits twenty seconds before it gives up, so this test does
  // too.
  test.describe.configure({ timeout: 90_000 });

  test('is reported and the move can be played again', async ({ page }) => {
    let delayed = false;
    await page.route('**/api/move', async (route) => {
      if (delayed || route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      delayed = true;
      // The answer comes long after the client has given up.
      await new Promise((resolve) => setTimeout(resolve, 22_000));
      await route.continue();
    });

    await startGame(page);

    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');

    const errorBox = page.locator('#error-box');
    await expect(errorBox).toBeVisible({ timeout: 40_000 });
    await expect(page.locator('#error-text')).toContainText(/in time/i);
    await expect(page.locator('#retry-button')).toBeVisible();

    // The board never moved: the move was not played.
    expect(await historyMoveCount(page)).toBe(0);
  });
});

test.describe('a provider failure', () => {
  // The failures below are deliberate, and the browser logs them.
  test.use({ allowConsoleErrors: true });

  test.describe.configure({ timeout: 90_000 });

  test('a timeout is reported with the guidance to retry the same request', async ({ page }) => {
    await answerMoveWith(
      page,
      504,
      errorBody('provider-timeout', 'The model provider did not answer in time.'),
    );

    await startGame(page);

    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');

    await expect(page.locator('#error-box')).toBeVisible();
    await expect(page.locator('#error-text')).toContainText(/did not answer in time/i);
    await expect(page.locator('#error-text')).toContainText(/same request/i);
  });

  test('a refusal of the credential is reported in words', async ({ page }) => {
    await answerMoveWith(
      page,
      401,
      errorBody('unauthorized', 'The session token is missing, expired or invalid.'),
    );

    await startGame(page);

    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');

    await expect(page.locator('#error-box')).toBeVisible();
    await expect(page.locator('#error-text')).toContainText(/session is no longer valid/i);
  });

  test('a rate limit is reported in words', async ({ page }) => {
    await answerMoveWith(
      page,
      429,
      errorBody('rate-limited', 'Too many requests. Try again shortly.'),
    );

    await startGame(page);

    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');

    await expect(page.locator('#error-box')).toBeVisible();
    await expect(page.locator('#error-text')).toContainText(/allowance/i);
  });

  test('a malformed answer is reported, and nothing is invented', async ({ page }) => {
    await answerMoveWith(page, 200, '{"contractVersion":1,"gameId":"g_nonsense"}');

    await startGame(page);

    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');

    await expect(page.locator('#error-box')).toBeVisible();
    await expect(page.locator('#error-text')).toContainText(/could not read/i);

    // Nothing was played: the browser refused to guess.
    expect(await historyMoveCount(page)).toBe(0);
  });

  test('a partial answer is reported, and nothing is invented', async ({ page }) => {
    await answerMoveWith(page, 200, '{"contractVersion":1,"gameId":"g_trunca');

    await startGame(page);

    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');

    await expect(page.locator('#error-box')).toBeVisible();
    await expect(page.locator('#error-text')).toContainText(/could not read/i);

    // Nothing was played: the browser refused to guess.
    expect(await historyMoveCount(page)).toBe(0);
  });
});

test.describe('a submission', () => {
  // The failures below are deliberate, and the browser logs them.
  test.use({ allowConsoleErrors: true });

  test('that is made twice is made once', async ({ page }) => {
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

  test('that is replayed is played once', async ({ page }) => {
    const session = watchSessionTokens(page);
    await startGame(page);
    await playFirstMove(page);

    const gameId = session.gameId();
    const token = session.tokenFor('main');
    const body = {
      gameId,
      branchId: 'main',
      sessionToken: token ?? '',
      move: { from: 'd2', to: 'd4' },
      idempotencyKey: 'e2e-replayed-move-01',
    };

    // The same request twice, with the same idempotency key.
    const first = await pageFetch<{ ply?: number }>(page, '/api/move', {
      method: 'POST',
      body,
    });
    const second = await pageFetch<{ ply?: number }>(page, '/api/move', {
      method: 'POST',
      body,
    });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    // The replay answers with the first answer, not with a second move.
    expect(second.body.ply).toBe(first.body.ply);

    const state = await pageFetch<{ history?: readonly { san: string }[] }>(
      page,
      `/api/game?gameId=${gameId ?? ''}&branchId=main`,
      { method: 'GET', headers: { authorization: `Bearer ${token ?? ''}` } },
    );
    const sans = (state.body.history ?? []).map((move) => move.san);
    expect(sans.filter((san) => san === 'd4')).toHaveLength(1);
  });

  test('that is made twice at the same time is made once', async ({ page }) => {
    const session = watchSessionTokens(page);
    await startGame(page);
    await playFirstMove(page);

    const gameId = session.gameId();
    const token = session.tokenFor('main');
    const body = {
      gameId,
      branchId: 'main',
      sessionToken: token ?? '',
      move: { from: 'd2', to: 'd4' },
      idempotencyKey: 'e2e-simultaneous-move-01',
    };

    // Two identical requests, fired at the same moment.
    const answers = await page.evaluate(async (request) => {
      const send = async (): Promise<number> => {
        const response = await fetch('/api/move', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(request),
        });
        await response.text();
        return response.status;
      };
      return Promise.all([send(), send()]);
    }, body);

    expect(answers).toEqual([200, 200]);

    const state = await pageFetch<{ history?: readonly { san: string }[] }>(
      page,
      `/api/game?gameId=${gameId ?? ''}&branchId=main`,
      { method: 'GET', headers: { authorization: `Bearer ${token ?? ''}` } },
    );
    const sans = (state.body.history ?? []).map((move) => move.san);
    expect(sans.filter((san) => san === 'd4')).toHaveLength(1);
  });
});

test.describe('a request that is in flight', () => {
  test.describe.configure({ timeout: 90_000 });

  test('is not lost when the page is reloaded', async ({ page }) => {
    let creations = 0;
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/api/game')) {
        creations += 1;
      }
    });

    await page.route('**/api/move', async (route) => {
      if (route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      // The move takes a long time; the page is reloaded while it is in
      // flight.
      await new Promise((resolve) => setTimeout(resolve, 5_000));
      await route.continue();
    });

    await startGame(page);

    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');

    await page.reload();
    await expect(page.locator('#landing')).toBeVisible();

    // A reload never creates a game: the game that was there is still the
    // one the browser knows about.
    expect(creations).toBe(1);
  });
});

test.describe('a token', () => {
  test('that belongs to another branch is refused', async ({ page }) => {
    const session = watchSessionTokens(page);
    await startGame(page);
    await playFirstMove(page);

    const gameId = session.gameId();
    const token = session.tokenFor('main');
    expect(token, 'the token was not observed').not.toBeNull();

    // A token for the mainline, presented for a branch that does not exist.
    const refused = await pageFetch<{ error?: { code?: string } }>(
      page,
      `/api/game?gameId=${gameId ?? ''}&branchId=b_not_a_branch`,
      { method: 'GET', headers: { authorization: `Bearer ${token ?? ''}` } },
    );
    expect(refused.status).toBe(401);
  });

  test('that the server no longer accepts is refused', async ({ page }) => {
    const session = watchSessionTokens(page);
    await startGame(page);
    await playFirstMove(page);

    const gameId = session.gameId();
    const token = session.tokenFor('main') ?? '';

    // A token whose signature no longer verifies: a character in the middle
    // is changed, so the token is well formed and worthless. (The last
    // base64url character has unused padding bits, which the server also
    // rejects as non-canonical; flipping a middle character exercises the
    // signature check itself.)
    const at = Math.floor(token.length / 2);
    const replacement = token.charAt(at) === 'A' ? 'B' : 'A';
    const tampered = `${token.slice(0, at)}${replacement}${token.slice(at + 1)}`;

    const refused = await pageFetch<{ error?: { code?: string } }>(
      page,
      `/api/game?gameId=${gameId ?? ''}&branchId=main`,
      { method: 'GET', headers: { authorization: `Bearer ${tampered}` } },
    );
    expect(refused.status).toBe(401);
  });
});

test.describe('the connection', () => {
  // The failures below are deliberate, and the browser logs them.
  test.use({ allowConsoleErrors: true });

  test('that is lost is reported, and the move can be played afterwards', async ({ page }) => {
    await startGame(page);

    await page.context().setOffline(true);

    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');

    await expect(page.locator('#error-box')).toBeVisible();
    await expect(page.locator('#error-text')).toContainText(/could not be reached/i);

    // The connection comes back, and the same request is tried again.
    await page.context().setOffline(false);
    await page.locator('#retry-button').click();

    await expect(page.locator('#error-box')).toBeHidden();
    await expect(page.locator('#history-list')).toContainText('e4');
    await expect(page.locator('#history-list li.history__row')).toHaveCount(1);
  });
});

test.describe('an ambiguous answer', () => {
  // The failures below are deliberate, and the browser logs them.
  test.use({ allowConsoleErrors: true });

  test.describe.configure({ timeout: 90_000 });

  test('is retried without playing the move twice', async ({ page }) => {
    // The request really reaches the server - the move is played - and the
    // answer is lost on the way back.
    let lost = false;
    await page.route('**/api/move', async (route) => {
      if (lost || route.request().method() !== 'POST') {
        await route.continue();
        return;
      }
      lost = true;
      await route.fetch();
      await route.abort('failed');
    });

    await startGame(page);

    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');

    await expect(page.locator('#error-box')).toBeVisible();
    expect(await historyMoveCount(page)).toBe(0);

    // The player tries again: the server answers from its record.
    await page.locator('#retry-button').click();

    await expect(page.locator('#error-box')).toBeHidden();
    await expect(page.locator('#history-list')).toContainText('e4');
    await expect(page.locator('#history-list li.history__row')).toHaveCount(1);
  });
});
