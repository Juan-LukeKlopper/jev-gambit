/**
 * The rules of chess, played through the interface.
 *
 * These tests drive the real application: the built web app, the real API,
 * the real Durable Object. The only thing they never do is mock the
 * application's own backend.
 *
 * The lines that cannot be written down — castling and en passant — are
 * **searched for** against the deployment's own provider before they are
 * played, so they cannot go stale: if the provider changes, the search
 * finds a different line or fails loudly.
 */

import { readFile } from 'node:fs/promises';

import { expect, test } from './support/fixtures.js';
import {
  clickSquare,
  dismissWinScreen,
  historyRows,
  playMoves,
  readMirror,
  startGame,
  waitForMirror,
} from './support/app.js';
import {
  MATE_STEPS,
  PROMOTION_STEPS,
  findCastlingLine,
  findEnPassantLine,
  findFivefoldLine,
} from './support/lines.js';

test.describe('castling', () => {
  // The line is searched for when it is first needed, which takes a while.
  test.describe.configure({ timeout: 180_000 });

  test('moves the king and the rook together', async ({ page }) => {
    const line = findCastlingLine();
    await startGame(page);

    // Everything up to the position in which the player may castle.
    await playMoves(page, line);

    await clickSquare(page, 'e1');
    await clickSquare(page, 'g1');

    // The king is on g1 and the rook is on f1: they moved together.
    await waitForMirror(page, { g1: 'white-k', f1: 'white-r' });
  });

  test('is recorded in the move list as a castle', async ({ page }) => {
    const line = findCastlingLine();
    await startGame(page);

    await playMoves(page, line);

    await clickSquare(page, 'e1');
    await clickSquare(page, 'g1');

    await expect(page.locator('#history-list')).toContainText('O-O');
  });
});

test.describe('en passant', () => {
  // The line is searched for when it is first needed, which takes a while.
  test.describe.configure({ timeout: 180_000 });

  test('takes the pawn that passed by', async ({ page }) => {
    const line = findEnPassantLine();
    await startGame(page);

    await playMoves(page, line);

    // The pawn that passed by is on b5; the player may take it as it goes.
    await clickSquare(page, 'a5');
    await clickSquare(page, 'b6');

    // The pawn is on b6 and the pawn that passed by is gone.
    await waitForMirror(page, { b6: 'white-p', b5: null });
  });

  test('is recorded in the move list as a capture', async ({ page }) => {
    const line = findEnPassantLine();
    await startGame(page);

    await playMoves(page, line);

    await clickSquare(page, 'a5');
    await clickSquare(page, 'b6');

    await expect(page.locator('#history-list')).toContainText('axb6');
  });
});

test.describe('promotion', () => {
  test('offers all four pieces and plays the one that was chosen', async ({ page }) => {
    const sent: { from: string; to: string; promotion?: string }[] = [];
    page.on('request', (request) => {
      if (request.method() !== 'POST' || !request.url().endsWith('/api/move')) {
        return;
      }
      const raw = request.postData();
      if (raw === null) {
        return;
      }
      const parsed = JSON.parse(raw) as {
        readonly move?: { readonly from: string; readonly to: string; readonly promotion?: string };
      };
      if (parsed.move !== undefined) {
        sent.push(parsed.move);
      }
    });

    await startGame(page);

    for (const step of PROMOTION_STEPS) {
      await clickSquare(page, step.from);
      await clickSquare(page, step.to);
      await waitForMirror(page, step.after);
    }

    await clickSquare(page, 'b7');
    await clickSquare(page, 'b8');

    const dialog = page.locator('#promotion');
    await expect(dialog).toBeVisible();
    for (const piece of ['q', 'r', 'b', 'n']) {
      await expect(page.locator(`#promotion [data-promotion="${piece}"]`)).toBeVisible();
    }

    await page.locator('#promotion [data-promotion="q"]').click();

    await expect(dialog).toBeHidden();
    await expect(page.locator('#history-list')).toContainText('b8=Q');
    await waitForMirror(page, { b8: 'white-q' });

    const last = sent[sent.length - 1];
    expect(last?.from).toBe('b7');
    expect(last?.to).toBe('b8');
    expect(last?.promotion).toBe('q');
  });
});

test.describe('fivefold repetition', () => {
  // The search for a fivefold line takes a while.
  test.describe.configure({ timeout: 180_000 });

  test('ends the game as a draw', async ({ page }) => {
    const line = findFivefoldLine({ budgetMs: 3_000 });

    test.skip(
      line === null,
      "this deployment's deterministic provider cannot produce a fivefold repetition: " +
        'its answer is derived from the whole FEN — the half-move clock and the move number ' +
        'included — so in a position it has already seen it answers differently, and the ' +
        'position never occurs a fifth time.',
    );

    await startGame(page);

    await playMoves(page, line ?? []);

    const over = page.locator('#game-over');
    await expect(over).toBeVisible();
    await expect(page.locator('#game-over-text')).toContainText('Draw');
    await expect(page.locator('#game-over-text')).toContainText(/repetition/i);
  });
});

test.describe('the export', () => {
  test('carries the result of the game', async ({ page }) => {
    await startGame(page);

    for (const step of MATE_STEPS) {
      await clickSquare(page, step.from);
      await clickSquare(page, step.to);
      await waitForMirror(page, step.after);
    }

    await expect(page.locator('#game-over')).toBeVisible();
    await dismissWinScreen(page);

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('#pgn-button').click(),
    ]);

    const path = await download.path();
    expect(path, 'the PGN download produced no file').not.toBeNull();
    const pgn = await readFile(path ?? '', 'utf8');

    // The result token is the server's: White won by checkmate.
    expect(pgn).toContain('[Result "1-0"]');
    expect(pgn.trimEnd().endsWith('1-0')).toBe(true);
    expect(pgn).toContain('[Termination "checkmate"]');
    // The export names the game and the branch, and nothing else.
    expect(download.suggestedFilename()).toMatch(/^jevs-gambit-.*\.pgn$/);
  });
});

test.describe('claiming a draw', () => {
  test('has no control anywhere in the interface', async ({ page }) => {
    await startGame(page);

    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');
    await expect(page.locator('#history-list')).toContainText('e4');

    // Claiming is not implemented in the API (ADR-014), so there is no
    // control for it: no button, no link and no other activatable thing
    // whose name mentions a claim.
    const controls = page.locator(
      'button, a[href], input, select, textarea, [role="button"], [role="link"]',
    );
    const count = await controls.count();
    for (let index = 0; index < count; index += 1) {
      const control = controls.nth(index);
      const name = [
        await control.textContent(),
        await control.getAttribute('aria-label'),
        await control.getAttribute('title'),
        await control.getAttribute('name'),
      ]
        .filter((value): value is string => value !== null && value !== '')
        .join(' ');
      expect(name, 'the interface offers a control for claiming a draw').not.toMatch(/claim/i);
    }
  });
});

test.describe('the end of the game', () => {
  test('the game-over panel names the result and the reason', async ({ page }) => {
    await startGame(page);

    for (const step of MATE_STEPS) {
      await clickSquare(page, step.from);
      await clickSquare(page, step.to);
      await waitForMirror(page, step.after);
    }

    const over = page.locator('#game-over');
    await expect(over).toBeVisible();
    await expect(page.locator('#game-over-text')).toContainText('White wins');
    await expect(page.locator('#game-over-text')).toContainText('checkmate');
    // The panel names the model that actually played.
    await expect(page.locator('#game-over-text')).toContainText(/Mock \(deterministic\)/);

    // The board is locked once the game is over: the pawn that is on d4
    // cannot be moved.
    await clickSquare(page, 'd4');
    const cells = await readMirror(page);
    expect(cells.find((cell) => cell.square === 'd4')?.piece).toBe('white-p');
  });
});

test.describe('the move list', () => {
  test('shows one row for every full move', async ({ page }) => {
    await startGame(page);

    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');
    await expect(page.locator('#history-list')).toContainText('a5');

    const rows = await historyRows(page);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.[0]).toBe('e4');
    expect(rows[0]?.[1]).toBe('a5');
  });
});
