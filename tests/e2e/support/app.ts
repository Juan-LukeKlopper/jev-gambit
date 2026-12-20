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
 *
 * The free demo is chosen **through the interface**: the landing screen
 * really does offer the deployment's providers, and the mock is one of them.
 * Nothing here rewrites a request.
 */

import { expect, type Page } from '@playwright/test';

/** The provider that needs no credential and answers deterministically. */
export const MOCK_PROVIDER = 'mock';

/**
 * The play option that names the free demo.
 *
 * An option's identifier is `<mode>:<provider>`, so the deployment's own
 * sponsored option for the mock is `sponsored:mock`.
 */
export const DEMO_OPTION_ID = `sponsored:${MOCK_PROVIDER}`;

/** One square of the accessible board mirror. */
export interface MirrorCell {
  readonly square: string;
  readonly piece: string | null;
  readonly selected: boolean;
  readonly target: boolean;
  readonly label: string;
}

/** The provider list the deployment advertises. */
export interface ProviderDescriptor {
  readonly id: string;
  readonly label: string;
  readonly supportsProbabilities: boolean;
  readonly supportsByok: boolean;
  readonly requiresAccountId: boolean;
  readonly models: readonly string[];
  readonly billable: boolean;
  readonly configured: boolean;
}

/** The answer of `GET /api/providers`. */
export interface ProvidersBody {
  readonly providers: readonly ProviderDescriptor[];
  readonly demoMode: boolean;
}

/** One way to start a game, as the landing screen offers it. */
export interface ProviderOption {
  /** The option's identifier, `<mode>:<provider>`. */
  readonly id: string;
  /** The heading of the option. */
  readonly title: string;
  /** What the option means. */
  readonly description: string;
  /** The badge the option carries: "Free" or "Your key". */
  readonly badge: string;
}

/** Read the deployment's own provider list. */
export async function readProviders(page: Page): Promise<ProvidersBody> {
  const response = await page.request.get('/api/providers');
  expect(response.ok(), 'the provider list could not be read').toBe(true);
  return (await response.json()) as ProvidersBody;
}

/** Open the application and wait for the landing page. */
export async function openApp(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.locator('#landing')).toBeVisible();
  // The deployment's answer has arrived: the ways to play are on screen.
  await expect(page.locator('#landing-options input[type="radio"]').first()).toBeVisible();
}

/** Every way to play that the landing screen offers. */
export async function readProviderOptions(page: Page): Promise<ProviderOption[]> {
  return page.locator('#landing-options .provider').evaluateAll((options) =>
    options.map((option) => {
      const element = option as HTMLElement;
      const title = element.querySelector('.provider__title');
      const description = element.querySelector('.provider__description');
      const badge = element.querySelector('.provider__badge');
      const input = element.querySelector('input');
      return {
        id: element.dataset.optionId ?? input?.getAttribute('value') ?? '',
        title: title?.textContent ?? '',
        description: description?.textContent ?? '',
        badge: badge?.textContent ?? '',
      };
    }),
  );
}

/**
 * Choose a way to play, the way a player does: by clicking its radio.
 *
 * @throws Error when the deployment does not offer the option at all.
 */
export async function selectOption(page: Page, optionId: string): Promise<void> {
  const radio = page.locator(`#landing-options input[value="${optionId}"]`);
  if ((await radio.count()) !== 1) {
    const offered = (await readProviderOptions(page)).map((option) => option.id);
    throw new Error(
      `the deployment does not offer the option ${optionId}; it offers ${offered.join(', ')}`,
    );
  }
  await radio.check();
  await expect(radio).toBeChecked();
}

/**
 * Choose the free demo.
 *
 * The demo is the deployment's own sponsored option for the mock: it needs
 * no credential, makes no network call and costs nothing. It is chosen
 * through the landing screen, exactly as a player chooses it.
 */
export async function selectDemoProvider(page: Page): Promise<void> {
  // The options are loaded from the server, so wait for them before
  // deciding which one to pick.
  await expect(page.locator('#landing-options input[type="radio"]').first()).toBeVisible();
  const demo = page.locator(`#landing-options input[value="${DEMO_OPTION_ID}"]`);
  if ((await demo.count()) === 1) {
    await demo.check();
    await expect(demo).toBeChecked();
    await expect(page.locator('#landing-byok')).toBeHidden();
    return;
  }

  // The deployment does not offer the mock under that identifier: fall back
  // to the first option that does not ask for a key.
  const values = await page
    .locator('#landing-options input[type="radio"]')
    .evaluateAll((inputs) => inputs.map((input) => input.getAttribute('value') ?? ''));
  const free = values.find((value) => !value.startsWith('byok:'));
  if (free === undefined) {
    throw new Error(
      `the deployment offers no option that can be played without a credential: ${values.join(', ')}`,
    );
  }
  await selectOption(page, free);
}

/** Start a game against the free demo and wait for the board to be on screen. */
export async function startGame(page: Page): Promise<void> {
  await openApp(page);
  await selectDemoProvider(page);
  await page.locator('#play-button').click();
  await expect(page.locator('#game')).toBeVisible();
  await expect(page.locator('#board-canvas canvas')).toBeVisible();
}

/**
 * Dismiss the end-of-game dialog so the board and panels can be used again.
 *
 * The dialog is an overlay; a test that wants to interact with the page
 * beneath it (export, layout, board lock check) has to review the board first.
 */
export async function dismissWinScreen(page: Page): Promise<void> {
  const dialog = page.locator('#win-screen');
  if (!(await dialog.isVisible())) {
    return;
  }
  await page.locator('#win-screen [data-win-action="review"]').click();
  await expect(dialog).toBeHidden();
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

/** How many moves the history holds. */
export async function historyMoveCount(page: Page): Promise<number> {
  return page.locator('#history-list .history__move').count();
}

/**
 * Play a line of moves, waiting for each one to have been played.
 *
 * The wait is on the state - the board has settled on the new position - and
 * not on a pause, so a slow machine makes the test slower rather than
 * flaky, and a fast machine does not make it racy.
 */
export async function playMoves(
  page: Page,
  moves: readonly { readonly from: string; readonly to: string }[],
): Promise<void> {
  for (const move of moves) {
    await clickSquare(page, move.from);
    await clickSquare(page, move.to);
    await expect
      .poll(
        async () => {
          const cells = await readMirror(page);
          const from = cells.find((cell) => cell.square === move.from)?.piece ?? null;
          const to = cells.find((cell) => cell.square === move.to)?.piece ?? null;
          return from === null && to !== null;
        },
        { timeout: 20_000 },
      )
      .toBe(true);
  }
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

// ── The alternate timeline ─────────────────────────────────────────────────

/** One alternative the model considered, as the timeline shows it. */
export interface TimelineAlternative {
  /** The move identifier the server gave it. */
  readonly moveId: string;
  /** The move in SAN. */
  readonly san: string;
  /** The preference the provider gave it, if it ranked the alternatives. */
  readonly preference: string;
}

/** One branch the player has opened. */
export interface TimelineBranch {
  readonly branchId: string;
  readonly label: string;
  readonly description: string;
  readonly active: boolean;
}

/** The alternatives the timeline is showing. */
export async function readAlternatives(page: Page): Promise<TimelineAlternative[]> {
  return page.locator('#timeline-host [data-timeline="alternatives"] > li').evaluateAll((rows) =>
    rows.map((row) => {
      const element = row as HTMLElement;
      const preview = element.querySelector('[data-timeline="preview"]');
      const preference = element.querySelector('[data-timeline="preference"]');
      return {
        moveId: element.dataset.moveId ?? '',
        san: preview?.textContent ?? '',
        preference: preference?.textContent ?? '',
      };
    }),
  );
}

/** The branches the timeline is showing. */
export async function readBranches(page: Page): Promise<TimelineBranch[]> {
  return page.locator('#timeline-host [data-timeline="branches"] > li').evaluateAll((rows) =>
    rows.map((row) => {
      const element = row as HTMLElement;
      const button = element.querySelector('[data-timeline="select-branch"]');
      const description = element.querySelector('.jev-timeline__branch-meta');
      return {
        branchId: element.dataset.branchId ?? '',
        label: button?.textContent ?? '',
        description: description?.textContent ?? '',
        active: button?.getAttribute('aria-current') === 'true',
      };
    }),
  );
}

/** Wait until the timeline is showing the given number of branches. */
export async function waitForBranches(page: Page, count: number): Promise<TimelineBranch[]> {
  await expect
    .poll(async () => (await readBranches(page)).length, { timeout: 20_000 })
    .toBeGreaterThanOrEqual(count);
  return readBranches(page);
}

/** The failure the timeline is showing, if it is showing one. */
export async function timelineError(page: Page): Promise<string> {
  const error = page.locator('#timeline-host [data-timeline="error"]');
  if ((await error.count()) === 0) {
    return '';
  }
  return (await error.textContent()) ?? '';
}

/** The note the timeline puts above the alternatives. */
export async function timelineNote(page: Page): Promise<string> {
  return (await page.locator('#timeline-host .jev-timeline__note').textContent()) ?? '';
}

/** The sentence the timeline's own live region is announcing. */
export async function timelineLiveText(page: Page): Promise<string> {
  return (await page.locator('#timeline-host [data-timeline="live"]').textContent()) ?? '';
}

/** Play an alternative instead: click the button that forks the branch. */
export async function branchToAlternative(page: Page, moveId: string): Promise<void> {
  const button = page.locator(`#timeline-host [data-timeline="branch"][data-move-id="${moveId}"]`);
  await expect(button).toBeVisible();
  await button.click();
}

/** Go back to the mainline. */
export async function returnToMainline(page: Page): Promise<void> {
  const button = page.locator('#timeline-host [data-timeline="return-mainline"]');
  await expect(button).toBeVisible();
  await button.click();
  await waitForActiveBranch(page, 'main');
}

/** Look at another branch. */
export async function selectBranch(page: Page, branchId: string): Promise<void> {
  const button = page.locator(
    `#timeline-host [data-timeline="select-branch"][data-branch-id="${branchId}"]`,
  );
  await expect(button).toBeVisible();
  await button.click();
  await waitForActiveBranch(page, branchId);
}

/**
 * Wait until the timeline says a branch is the one being shown.
 *
 * The mark is on the branch's own control, so the wait is on the state and
 * not on a pause.
 */
export async function waitForActiveBranch(page: Page, branchId: string): Promise<void> {
  await expect(
    page.locator(`#timeline-host [data-timeline="select-branch"][data-branch-id="${branchId}"]`),
  ).toHaveAttribute('aria-current', 'true', { timeout: 20_000 });
}

// ── Talking to the API from the page ───────────────────────────────────────

/** What a request made from the page answered with. */
export interface PageResponse<T = unknown> {
  readonly status: number;
  readonly body: T;
}

/**
 * Make a request from the page, so it carries the page's own cookies and
 * is subject to the browser's own rules.
 */
export async function pageFetch<T = unknown>(
  page: Page,
  path: string,
  init: {
    readonly method?: string;
    readonly body?: unknown;
    readonly headers?: Readonly<Record<string, string>>;
  } = {},
): Promise<PageResponse<T>> {
  return page.evaluate(
    async ({ path: target, method, body, headers }) => {
      const response = await fetch(target, {
        method,
        headers: {
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await response.text();
      let parsed: unknown = text;
      try {
        parsed = JSON.parse(text) as unknown;
      } catch {
        // The body was not JSON; the text is the answer.
      }
      return { status: response.status, body: parsed as T };
    },
    { path, method: init.method ?? 'GET', body: init.body, headers: init.headers ?? {} },
  );
}

/** A session token the application holds, as the application sees it. */
export interface SessionTokens {
  /** The token for a branch. */
  readonly tokenFor: (branchId: string) => string | null;
  /** The game the tokens belong to. */
  readonly gameId: () => string | null;
}

/**
 * Watch the session tokens the server hands out.
 *
 * The tokens travel in the `Authorization` header for a game-state read and
 * in the body of every state change, so they are read out of the answers
 * rather than out of the application's memory.
 */
export function watchSessionTokens(page: Page): SessionTokens {
  const tokens = new Map<string, string>();
  let gameId: string | null = null;

  const record = (body: unknown): void => {
    if (typeof body !== 'object' || body === null) {
      return;
    }
    const record_ = body as {
      readonly gameId?: string;
      readonly branchId?: string;
      readonly sessionToken?: string;
    };
    if (typeof record_.gameId === 'string') {
      gameId = record_.gameId;
    }
    if (typeof record_.branchId === 'string' && typeof record_.sessionToken === 'string') {
      tokens.set(record_.branchId, record_.sessionToken);
    }
  };

  page.on('response', (response) => {
    if (!response.url().includes('/api/')) {
      return;
    }
    void response
      .json()
      .then(record)
      .catch(() => {
        // Not every answer is JSON.
      });
  });

  return {
    tokenFor: (branchId: string) => tokens.get(branchId) ?? null,
    gameId: () => gameId,
  };
}
