/**
 * The game, played through the interface.
 *
 * These tests drive the real application: the built web app, the real API,
 * the real Durable Object. The only thing they never do is mock the
 * application's own backend.
 */

import { expect, test } from './support/fixtures.js';
import {
  clickSquare,
  cursorSquare,
  dragSquare,
  historyRows,
  liveRegionText,
  pressSquare,
  readMirror,
  selectDemoProvider,
  startGame,
  statusLine,
  waitForMirror,
} from './support/app.js';
import { MATE_STEPS, PROMOTION_STEPS, STALEMATE_STEPS, verifyLines } from './support/lines.js';

test.beforeAll(() => {
  // The lines are re-simulated before they are played: a line that no longer
  // reaches what it is supposed to reach must fail loudly, not silently.
  verifyLines();
});

test.describe('the landing page and the board', () => {
  test('the landing page renders and a game can be started', async ({ page }) => {
    await page.goto('/');

    await expect(page.locator('#landing')).toBeVisible();
    await expect(page.locator('.landing__eyebrow')).toContainText("Jev's Gambit");
    await expect(page.locator('#landing-title')).toContainText('decision model');
    await expect(page.locator('#game')).toBeHidden();

    // The button is enabled only once an opponent has been chosen: this is
    // the opposite of a dead button, and the test says so explicitly.
    await selectDemoProvider(page);
    await expect(page.locator('#play-button')).toBeEnabled();

    await page.locator('#play-button').click();

    await expect(page.locator('#game')).toBeVisible();
    await expect(page.locator('#landing')).toBeHidden();
    await expect(page.locator('#board-canvas canvas')).toBeVisible();
    await expect(page.locator('#status-line')).toContainText('Your move');
  });

  test('the board renders with 64 squares and 32 pieces', async ({ page }) => {
    await startGame(page);

    const cells = await readMirror(page);
    expect(cells.length).toBe(64);
    expect(cells.filter((cell) => cell.piece !== null).length).toBe(32);

    // The canvas itself is drawn and has a sensible size.
    const box = await page.locator('#board-canvas canvas').boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(100);
    expect(box?.height ?? 0).toBeGreaterThan(100);
  });

  test('selecting a piece highlights its legal destinations', async ({ page }) => {
    await startGame(page);

    await clickSquare(page, 'e2');

    const cells = await readMirror(page);
    expect(cells.filter((cell) => cell.selected).map((cell) => cell.square)).toEqual(['e2']);
    expect(
      cells
        .filter((cell) => cell.target)
        .map((cell) => cell.square)
        .sort(),
    ).toEqual(['e3', 'e4']);
  });
});

test.describe('playing a move', () => {
  test('a legal move produces a model reply and the history updates', async ({ page }) => {
    await startGame(page);

    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');

    await expect(page.locator('#history-list')).toContainText('e4');
    const rows = await historyRows(page);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.[0]).toBe('e4');
    // The mock provider is deterministic: this is the move it answers with.
    expect(rows[0]?.[1]).toBe('a5');

    await expect(page.locator('#status-line')).toContainText('Your move');
  });

  test('the board shows the position the server produced', async ({ page }) => {
    await startGame(page);

    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');
    await expect(page.locator('#history-list')).toContainText('a5');

    await waitForMirror(page, { e2: null, e4: 'white-p', a5: 'black-p' });

    const cells = await readMirror(page);
    const pieceAt = (square: string): string | null =>
      cells.find((cell) => cell.square === square)?.piece ?? null;

    expect(pieceAt('e2')).toBeNull();
    expect(pieceAt('e4')).toBe('white-p');
    expect(pieceAt('a5')).toBe('black-p');
  });

  test('an illegal move cannot be made through the interface', async ({ page }) => {
    await startGame(page);
    await waitForMirror(page, { e2: 'white-p', e5: null });

    await clickSquare(page, 'e2');
    await clickSquare(page, 'e5');

    // Nothing happened: the history is empty and the pawn has not moved.
    await expect(page.locator('#history-list')).toContainText('No moves yet.');
    const cells = await readMirror(page);
    const e2 = cells.find((cell) => cell.square === 'e2');
    const e5 = cells.find((cell) => cell.square === 'e5');
    expect(e2?.piece).toBe('white-p');
    expect(e5?.piece).toBeNull();
  });

  test('a piece can be dragged to its destination', async ({ page }) => {
    await startGame(page);

    await dragSquare(page, 'e2', 'e4');

    await expect(page.locator('#history-list')).toContainText('e4');
    const rows = await historyRows(page);
    expect(rows[0]?.[0]).toBe('e4');
  });

  test('the game can be played with the keyboard alone', async ({ page }) => {
    await startGame(page);

    await pressSquare(page, 'e2');
    await expect(page.locator('#board-a11y [role="gridcell"][aria-selected="true"]')).toHaveCount(
      1,
    );

    await pressSquare(page, 'e4');

    await expect(page.locator('#history-list')).toContainText('e4');
    const rows = await historyRows(page);
    expect(rows[0]?.[0]).toBe('e4');
    expect(rows[0]?.[1]).toBe('a5');
  });

  test('the keyboard cursor is reported to assistive technology', async ({ page }) => {
    await startGame(page);

    await pressSquare(page, 'e2');
    expect(await cursorSquare(page)).toBe('square-e2');
  });
});

test.describe('the promotion selector', () => {
  test('appears on the last rank and the chosen piece is sent', async ({ page }) => {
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

    // Everything up to the promotion.
    for (const step of PROMOTION_STEPS) {
      await clickSquare(page, step.from);
      await clickSquare(page, step.to);
      await waitForMirror(page, step.after);
    }

    // The pawn is on the seventh rank now, and the last rank is free.
    const cells = await readMirror(page);
    expect(cells.find((cell) => cell.square === 'b7')?.piece).toBe('white-p');
    expect(cells.find((cell) => cell.square === 'b8')?.piece).toBeNull();

    // Moving to the last rank asks which piece the pawn becomes.
    await clickSquare(page, 'b7');
    await clickSquare(page, 'b8');

    const dialog = page.locator('#promotion');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Promote to');
    await expect(page.locator('#promotion [data-promotion="q"]')).toBeVisible();
    await expect(page.locator('#promotion [data-promotion="r"]')).toBeVisible();
    await expect(page.locator('#promotion [data-promotion="b"]')).toBeVisible();
    await expect(page.locator('#promotion [data-promotion="n"]')).toBeVisible();

    await page.locator('#promotion [data-promotion="n"]').click();

    await expect(dialog).toBeHidden();
    await expect(page.locator('#history-list')).toContainText('b8=N');

    // And the promotion really was sent.
    const last = sent[sent.length - 1];
    expect(last?.from).toBe('b7');
    expect(last?.to).toBe('b8');
    expect(last?.promotion).toBe('n');
  });
});

test.describe('a capture', () => {
  test('is animated and appears in the history', async ({ page }) => {
    await startGame(page);

    // The fourth step of the promotion line is a capture.
    const capture = PROMOTION_STEPS[3];
    expect(capture?.from).toBe('a6');
    expect(capture?.to).toBe('b7');

    for (const step of PROMOTION_STEPS) {
      await clickSquare(page, step.from);
      await clickSquare(page, step.to);
      await waitForMirror(page, step.after);
    }

    await expect(page.locator('#history-list')).toContainText('xb7');

    const cells = await readMirror(page);
    expect(cells.find((cell) => cell.square === 'b7')?.piece).toBe('white-p');
    expect(cells.find((cell) => cell.square === 'a6')?.piece).toBeNull();
  });
});

test.describe('the end of the game', () => {
  test('checkmate is detected and the game-over panel appears', async ({ page }) => {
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
    await expect(page.locator('#status-line')).toContainText('White wins');

    // A win is celebrated by the in-game dialog, which can be dismissed to
    // review the finished board.
    const winScreen = page.locator('#win-screen');
    await expect(winScreen).toBeVisible();
    await expect(winScreen).toHaveClass(/win-screen--win/);
    await expect(page.locator('#win-title')).toContainText(/checkmate/i);
    await page.locator('#win-screen [data-win-action="review"]').click();
    await expect(winScreen).toBeHidden();
  });

  test('a stalemate is detected and the game-over panel appears', async ({ page }) => {
    // A stalemate takes a long game to reach, and this line is fifty-seven
    // of the human's moves.
    test.setTimeout(300_000);

    await startGame(page);

    for (const step of STALEMATE_STEPS) {
      await clickSquare(page, step.from);
      await clickSquare(page, step.to);
      await waitForMirror(page, step.after);
    }

    const over = page.locator('#game-over');
    await expect(over).toBeVisible();
    await expect(page.locator('#game-over-text')).toContainText('Draw');
    await expect(page.locator('#game-over-text')).toContainText('stalemate');
    await expect(page.locator('#status-line')).toContainText('Draw');
  });

  test('restarting starts a fresh game with a fresh history', async ({ page }) => {
    await startGame(page);

    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');
    await expect(page.locator('#history-list')).toContainText('e4');

    await page.locator('#new-game-button').click();

    await expect(page.locator('#history-list')).toContainText('No moves yet.');
    const cells = await readMirror(page);
    expect(cells.length).toBe(64);
    expect(cells.filter((cell) => cell.piece !== null).length).toBe(32);
    expect(cells.find((cell) => cell.square === 'e2')?.piece).toBe('white-p');
    expect(cells.find((cell) => cell.square === 'e4')?.piece).toBeNull();
  });
});

test.describe('the live region', () => {
  test('announces whose turn it is', async ({ page }) => {
    await startGame(page);

    await expect.poll(async () => liveRegionText(page)).toContain('White');
    await expect(page.locator('#board-a11y [role="status"]')).toHaveAttribute(
      'aria-live',
      'polite',
    );
  });

  test('announces the move that was played', async ({ page }) => {
    await startGame(page);

    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');
    await expect(page.locator('#history-list')).toContainText('a5');

    await expect.poll(async () => liveRegionText(page)).toContain('a5');
  });

  test('the status line names the side to move', async ({ page }) => {
    await startGame(page);
    expect(await statusLine(page)).toContain('Your move');
  });
});
