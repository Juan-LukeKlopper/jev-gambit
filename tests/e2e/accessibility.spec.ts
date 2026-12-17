/**
 * The board as a screen reader sees it.
 *
 * The board is a canvas, which a screen reader cannot read. The application
 * mirrors it into a DOM grid for exactly this reason, and the tests below
 * check that the mirror really does describe the position, that the focus is
 * visible, and that the turn is announced.
 */

import { expect, test } from './support/fixtures.js';
import {
  clickSquare,
  liveRegionText,
  readMirror,
  startGame,
  waitForMirror,
} from './support/app.js';

test.describe('the accessible board', () => {
  test('exposes the piece list to a screen reader', async ({ page }) => {
    await startGame(page);

    const grid = page.locator('#board-a11y [role="grid"]');
    await expect(grid).toHaveAttribute('aria-label', 'Chess board');
    await expect(grid).toHaveAttribute('aria-rowcount', '8');
    await expect(grid).toHaveAttribute('aria-colcount', '8');
    await expect(page.locator('#board-a11y [role="gridcell"]')).toHaveCount(64);

    const cells = await readMirror(page);

    // Every square says what is on it, in words.
    for (const cell of cells) {
      expect(cell.label, `the square ${cell.square} has no label`).not.toBe('');
      expect(cell.label).toContain(cell.square);
    }

    // The pieces are named, not drawn.
    const king = cells.find((cell) => cell.square === 'e1');
    expect(king?.label).toContain('white king');
    expect(king?.piece).toBe('white-k');

    const pawn = cells.find((cell) => cell.square === 'e2');
    expect(pawn?.label).toContain('white pawn');
    expect(pawn?.piece).toBe('white-p');

    const blackKing = cells.find((cell) => cell.square === 'e8');
    expect(blackKing?.label).toContain('black king');
    expect(blackKing?.piece).toBe('black-k');

    // An empty square says so.
    const empty = cells.find((cell) => cell.square === 'e4');
    expect(empty?.label).toContain('empty');
    expect(empty?.piece).toBeNull();
  });

  test('keeps the mirror in step with the position', async ({ page }) => {
    await startGame(page);

    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');
    await expect(page.locator('#history-list')).toContainText('a5');
    await waitForMirror(page, { e4: 'white-p' });

    const cells = await readMirror(page);
    const e4 = cells.find((cell) => cell.square === 'e4');
    expect(e4?.piece).toBe('white-p');
    expect(e4?.label).toContain('white pawn');
  });
});

test.describe('focus', () => {
  test('is visible on the interactive controls', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#landing-options input[type="radio"]').first()).toBeVisible();
    await page.locator('#landing-options input[type="radio"]').last().check();
    await expect(page.locator('#play-button')).toBeEnabled();

    const play = page.locator('#play-button');
    // Reach the button with the keyboard rather than with `.focus()`: since
    // the radio was just clicked, the browser is in pointer modality and
    // `:focus-visible` correctly does not match a programmatic focus.
    for (let step = 0; step < 30; step += 1) {
      await page.keyboard.press('Tab');
      if (await play.evaluate((element) => document.activeElement === element)) {
        break;
      }
    }
    await expect(play).toBeFocused();

    const outline = await play.evaluate((element) => {
      const style = getComputedStyle(element);
      return { width: style.outlineWidth, style: style.outlineStyle };
    });
    expect(outline.style).not.toBe('none');
    expect(Number.parseFloat(outline.width)).toBeGreaterThan(0);
  });

  test('is visible on the board when the mirror has it', async ({ page }) => {
    await startGame(page);

    const grid = page.locator('#board-a11y [role="grid"]');
    await grid.evaluate((element) => {
      (element as HTMLElement).focus();
    });

    // The board frame shows where the focus is.
    const frame = await page.locator('.board-frame').evaluate((element) => {
      const style = getComputedStyle(element);
      return { width: style.outlineWidth, style: style.outlineStyle };
    });
    expect(frame.style).not.toBe('none');
    expect(Number.parseFloat(frame.width)).toBeGreaterThan(0);
  });
});

test.describe('the status region', () => {
  test('announces the turn', async ({ page }) => {
    await startGame(page);

    const live = page.locator('#board-a11y [role="status"]');
    await expect(live).toHaveAttribute('aria-live', 'polite');
    await expect(live).toHaveAttribute('aria-atomic', 'true');

    await expect.poll(async () => liveRegionText(page)).toContain('White');
    await expect.poll(async () => liveRegionText(page)).toContain('move');
  });
});
