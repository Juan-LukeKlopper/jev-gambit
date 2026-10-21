/**
 * Driving the application.
 *
 * Everything here works against the **real** application: the built web app
 * and the real API, on one origin. Nothing in the application's own backend
 * is mocked.
 *
 * The board is a canvas, so the pointer helpers work out where a square is
 * on the canvas and click there; the accessible mirror is a DOM grid, so the
 * keyboard helpers work through that.
 */

import { expect, type Page } from '@playwright/test';

/** The provider that needs no credential and answers deterministically. */
export const MOCK_PROVIDER = 'mock';

/** One square of the accessible board mirror. */
export interface MirrorCell {
  readonly square: string;
  readonly piece: string | null;
  readonly selected: boolean;
  readonly target: boolean;
  readonly label: string;
}

/** The provider list the deployment advertises. */
interface ProvidersBody {
  readonly providers: readonly { readonly id: string; readonly configured: boolean }[];
}

/**
 * Make sure the browser asks for a provider the deployment can serve.
 *
 * The application asks for the provider it was built with. When the
 * deployment holds no credential for it — which is the case in a
 * credential-free environment — the request would be refused and the game
 * could never start, so the request is rewritten to name the mock provider
 * instead.
 *
 * This is **not** a mock of the application's backend: the request still
 * goes to the real server and the answer is the real server's. It only
 * chooses which of the deployment's own providers to play against.
 */
export async function ensurePlayableProvider(page: Page): Promise<void> {
  const response = await page.request.get('/api/providers');
  expect(response.ok(), 'the provider list could not be read').toBe(true);
  const body = (await response.json()) as ProvidersBody;

  const wanted = body.providers.find((provider) => provider.id === 'jev');
  if (wanted?.configured === true) {
    // The deployment can serve the provider the application asks for.
    return;
  }

  await page.route('**/api/game', async (route) => {
    const request = route.request();
    if (request.method() !== 'POST') {
      await route.continue();
      return;
    }
    const raw = request.postData();
    if (raw === null) {
      await route.continue();
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      await route.continue();
      return;
    }
    if (typeof parsed !== 'object' || parsed === null) {
      await route.continue();
      return;
    }
    const record = parsed as Record<string, unknown>;
    await route.continue({
      postData: JSON.stringify({ ...record, provider: MOCK_PROVIDER }),
    });
  });
}

/** Open the application and wait for the landing page. */
export async function openApp(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('#landing')).toBeVisible();
  await expect(page.locator('#play-button')).toBeEnabled();
}

/** Start a game and wait for the board to be on screen. */
export async function startGame(page: Page): Promise<void> {
  await openApp(page);
  await ensurePlayableProvider(page);
  await page.locator('#play-button').click();
  await expect(page.locator('#game')).toBeVisible();
  await expect(page.locator('#board-canvas canvas')).toBeVisible();
}

/** The board's canvas. */
function boardCanvas(page: Page) {
  return page.locator('#board-canvas canvas');
}

/**
 * The point on the canvas that a square occupies.
 *
 * The window is scrolled if the square is off screen, so a square can be
 * reached whatever the size of the window is.
 */
async function squarePoint(page: Page, square: string): Promise<{ x: number; y: number }> {
  const canvas = boardCanvas(page);
  const viewport = page.viewportSize();

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const box = await canvas.boundingBox();
    expect(box, 'the board canvas has no size').not.toBeNull();
    if (box === null) {
      return { x: 0, y: 0 };
    }
    const col = square.charCodeAt(0) - 'a'.charCodeAt(0);
    const row = 8 - Number(square.slice(1));
    const x = box.x + (col + 0.5) * (box.width / 8);
    const y = box.y + (row + 0.5) * (box.height / 8);

    const onScreen =
      viewport === null || (x >= 0 && x <= viewport.width && y >= 0 && y <= viewport.height);
    if (onScreen) {
      return { x, y };
    }

    await page.evaluate((name) => {
      const element = document.querySelector('#board-canvas canvas');
      if (element === null) {
        return;
      }
      const rect = element.getBoundingClientRect();
      const rank = 8 - Number(name.slice(1));
      const top = rect.top + window.scrollY + (rank + 0.5) * (rect.height / 8);
      window.scrollTo(0, Math.max(0, top - window.innerHeight / 2));
    }, square);
  }

  throw new Error(`the square ${square} could not be brought on screen`);
}

/**
 * Click a square on the canvas.
 *
 * The board is drawn with White at the bottom, so file `a` is the leftmost
 * column and rank 8 is the top row.
 */
export async function clickSquare(page: Page, square: string): Promise<void> {
  const canvas = boardCanvas(page);
  await canvas.waitFor({ state: 'visible' });
  const point = await squarePoint(page, square);
  await page.mouse.click(point.x, point.y);
}

/** Drag a piece from one square to another. */
export async function dragSquare(page: Page, from: string, to: string): Promise<void> {
  const canvas = boardCanvas(page);
  await canvas.waitFor({ state: 'visible' });
  const start = await squarePoint(page, from);
  const end = await squarePoint(page, to);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 8 });
  await page.mouse.up();
}

/** Read the accessible board mirror. */
export async function readMirror(page: Page): Promise<MirrorCell[]> {
  return page.locator('#board-a11y [role="gridcell"]').evaluateAll((cells) =>
    cells.map((cell) => {
      const element = cell as HTMLElement;
      return {
        square: element.dataset.square ?? '',
        piece: element.dataset.piece ?? null,
        selected: element.getAttribute('aria-selected') === 'true',
        target: element.dataset.target === 'true',
        label: element.getAttribute('aria-label') ?? '',
      };
    }),
  );
}

/** The move list, one array of SAN strings per full move. */
export async function historyRows(page: Page): Promise<string[][]> {
  return page
    .locator('#history-list li')
    .evaluateAll((rows) =>
      rows.map((row) =>
        Array.from(row.querySelectorAll('.history__move')).map((cell) => cell.textContent ?? ''),
      ),
    );
}

/** The one-line status. */
export async function statusLine(page: Page): Promise<string> {
  return (await page.locator('#status-line').textContent()) ?? '';
}

/** The text the live region is announcing. */
export async function liveRegionText(page: Page): Promise<string> {
  return (await page.locator('#board-a11y [role="status"]').textContent()) ?? '';
}

/** The square the keyboard cursor is on. */
export async function cursorSquare(page: Page): Promise<string> {
  return (
    (await page.locator('#board-a11y [role="grid"]').getAttribute('aria-activedescendant')) ?? ''
  );
}

/**
 * Move the keyboard cursor and press Enter.
 *
 * The cursor starts on e1; the arrow keys move it and Enter activates it.
 */
export async function pressSquare(page: Page, square: string): Promise<void> {
  const grid = page.locator('#board-a11y [role="grid"]');
  await grid.evaluate((element) => {
    (element as HTMLElement).focus();
  });

  const active = await grid.getAttribute('aria-activedescendant');
  const match = /square-([a-h])([1-8])/.exec(active ?? '');
  let file = match?.[1] === undefined ? 4 : match[1].charCodeAt(0) - 'a'.charCodeAt(0);
  let rank = match?.[2] === undefined ? 1 : Number(match[2]);

  const target = { file: square.charCodeAt(0) - 'a'.charCodeAt(0), rank: Number(square.slice(1)) };
  for (let step = 0; step < 40; step += 1) {
    if (file === target.file && rank === target.rank) {
      break;
    }
    if (file !== target.file) {
      await page.keyboard.press(file < target.file ? 'ArrowRight' : 'ArrowLeft');
      file += file < target.file ? 1 : -1;
    } else {
      await page.keyboard.press(rank < target.rank ? 'ArrowUp' : 'ArrowDown');
      rank += rank < target.rank ? 1 : -1;
    }
  }

  await page.keyboard.press('Enter');
}

/**
 * Wait until the accessible mirror shows the pieces it is expected to show.
 *
 * The mirror is written when the board has finished animating, so this is
 * also the way to wait for a move to have been played through.
 */
export async function waitForMirror(
  page: Page,
  expected: Readonly<Record<string, string | null>>,
): Promise<void> {
  await expect
    .poll(
      async () => {
        const cells = await readMirror(page);
        return Object.entries(expected).every(
          ([square, piece]) =>
            (cells.find((cell) => cell.square === square)?.piece ?? null) === piece,
        );
      },
      { timeout: 20_000 },
    )
    .toBe(true);
}
