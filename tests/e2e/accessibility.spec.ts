/**
 * The board as a screen reader sees it.
 *
 * The board is a canvas, which a screen reader cannot read. The application
 * mirrors it into a DOM grid for exactly this reason, and the tests below
 * check that the mirror really does describe the position, that the focus is
 * visible, and that the turn is announced.
 */

import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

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

test.describe('automated accessibility audit (WCAG A/AA and best practice)', () => {
  async function expectNoViolations(page: Page): Promise<void> {
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
      .analyze();
    const summary = results.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      targets: violation.nodes.map((node) => node.target.join(' ')),
    }));
    expect(summary, JSON.stringify(summary, null, 2)).toEqual([]);
  }

  test('the landing screen (including the BYOK form when offered)', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#landing-options input[type="radio"]').first()).toBeVisible();

    const byok = page.locator('#landing-options input[value="byok:jev"]');
    if ((await byok.count()) === 1) {
      await byok.check();
      await expect(page.locator('#landing-byok')).toBeVisible();
    }

    await expectNoViolations(page);
    await expect(page.locator('main#landing')).toBeVisible();
  });

  test('the game view', async ({ page }) => {
    await startGame(page);
    await expect(page.locator('#board-a11y [role="grid"]')).toBeFocused();
    await expectNoViolations(page);

    // After a move the timeline renders the model's considered alternatives
    // and branch controls; audit those too.
    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');
    await expect(page.locator('#history-list')).toContainText('a5');
    await expect(page.locator('.jev-timeline')).toBeVisible();
    await expectNoViolations(page);
  });

  test('the end-of-game dialog', async ({ page }) => {
    // Audit the steady dialog state, not a frame of its entrance animation.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await startGame(page);

    await page.locator('#resign-button').click();
    await page.locator('#resign-confirm-button').click();
    const dialog = page.locator('#win-screen');
    await expect(dialog).toBeVisible();
    await expect(page.locator('#app')).toHaveAttribute('inert', '');

    await expectNoViolations(page);
  });
});

test.describe('focus moves with the view and stays inside dialogs', () => {
  test('entering a game focuses the board; changing opponent returns focus to the heading', async ({
    page,
  }) => {
    await startGame(page);
    await expect(page.locator('#board-a11y [role="grid"]')).toBeFocused();

    await page.locator('#change-opponent-button').click();
    await expect(page.locator('#landing')).toBeVisible();
    await expect(page.locator('#landing-title')).toBeFocused();
  });

  test('the resignation confirmation cancels with Escape and restores focus', async ({ page }) => {
    await startGame(page);

    await page.locator('#resign-button').click();
    await expect(page.locator('#resign-confirm')).toBeVisible();
    await expect(page.locator('#resign-confirm-button')).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(page.locator('#resign-confirm')).toBeHidden();
    await expect(page.locator('#resign-button')).toBeFocused();
  });

  test('the win dialog traps Tab, marks the page inert and returns focus on review', async ({
    page,
  }) => {
    await startGame(page);

    await page.locator('#resign-button').click();
    await page.locator('#resign-confirm-button').click();
    const dialog = page.locator('#win-screen');
    await expect(dialog).toBeVisible();
    await expect(page.locator('#app')).toHaveAttribute('inert', '');

    const again = page.locator('#win-screen [data-win-action="again"]');
    const review = page.locator('#win-screen [data-win-action="review"]');
    await expect(again).toBeFocused();

    await page.keyboard.press('Tab');
    await expect(review).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(again).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(review).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.locator('#app')).not.toHaveAttribute('inert', '');
    await expect(page.locator('#board-a11y [role="grid"]')).toBeFocused();
  });
});
