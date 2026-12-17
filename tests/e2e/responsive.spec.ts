/**
 * The board on every screen it has to work on.
 *
 * The board is the whole interface on a phone, so it has to fit the width
 * of the screen without the page scrolling sideways, and it has to survive
 * the window being resized and turned.
 */

import type { Page } from '@playwright/test';

import { expect, test } from './support/fixtures.js';
import { clickSquare, readMirror, startGame, waitForMirror } from './support/app.js';

/**
 * Wait for the canvas to catch up with a viewport change.
 *
 * The scale manager reacts to the browser's resize event; clicking before it
 * has re-measured the canvas would send the click to a stale square.
 */
async function waitForCanvasWidth(page: Page, maxWidth: number) {
  await expect
    .poll(async () => {
      const box = await page.locator('#board-canvas canvas').boundingBox();
      return box === null ? Number.POSITIVE_INFINITY : box.width;
    })
    .toBeLessThanOrEqual(maxWidth);
}

/** The screens the board has to work on. */
const VIEWPORTS = [
  { name: 'a small phone', width: 320, height: 568 },
  { name: 'a phone', width: 375, height: 667 },
  { name: 'a large phone', width: 390, height: 844 },
  { name: 'a tablet', width: 768, height: 1024 },
  { name: 'a desktop', width: 1280, height: 800 },
];

test.describe('the board at every size', () => {
  for (const viewport of VIEWPORTS) {
    test(`fits the width of ${viewport.name} without sideways scrolling`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await startGame(page);

      const canvas = await page.locator('#board-canvas canvas').boundingBox();
      expect(canvas?.width ?? 0).toBeGreaterThan(0);
      expect(canvas?.width ?? 0).toBeLessThanOrEqual(viewport.width);

      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);
    });
  }

  test('the board is square at every size', async ({ page }) => {
    for (const viewport of VIEWPORTS) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await startGame(page);

      const canvas = await page.locator('#board-canvas canvas').boundingBox();
      expect(canvas?.width ?? 0).toBeCloseTo(canvas?.height ?? 0, 0);
    }
  });
});

test.describe('resizing', () => {
  test('does not corrupt the board or the interaction', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await startGame(page);

    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');
    await expect(page.locator('#history-list')).toContainText('e4');
    await waitForMirror(page, { e4: 'white-p' });

    await page.setViewportSize({ width: 360, height: 640 });
    await waitForCanvasWidth(page, 360);

    // The mirror still describes the same position.
    const cells = await readMirror(page);
    expect(cells.length).toBe(64);
    expect(cells.find((cell) => cell.square === 'e4')?.piece).toBe('white-p');

    // And the board still plays.
    await clickSquare(page, 'd2');
    await clickSquare(page, 'd4');
    await expect(page.locator('#history-list')).toContainText('d4');
    await waitForMirror(page, { d4: 'white-p' });
  });

  test('an orientation change is handled', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await startGame(page);

    // Turn the phone over.
    await page.setViewportSize({ width: 844, height: 390 });
    await waitForCanvasWidth(page, 844);

    const canvas = await page.locator('#board-canvas canvas').boundingBox();
    expect(canvas?.width ?? 0).toBeGreaterThan(0);
    expect(canvas?.width ?? 0).toBeLessThanOrEqual(844);

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);

    // The game still works.
    await clickSquare(page, 'e2');
    await clickSquare(page, 'e4');
    await expect(page.locator('#history-list')).toContainText('e4');
    await waitForMirror(page, { e4: 'white-p' });
  });
});
