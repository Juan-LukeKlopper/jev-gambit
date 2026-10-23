/**
 * The alternate timeline.
 *
 * This is the face of the product's defining feature: the move the model
 * played, the moves it considered instead, and the branches that came out
 * of them.
 *
 * Every test here drives the real application. Where a scenario needs a
 * provider the deployment does not have — one that returns no distribution,
 * say — the fault is injected at the network boundary, so the request is
 * answered differently while the application's own client, store and
 * interface do the rest.
 */

import { expect, test } from './support/fixtures.js';
import type { Page } from '@playwright/test';
import {
  branchToAlternative,
  clickSquare,
  pageFetch,
  readAlternatives,
  readBranches,
  returnToMainline,
  selectBranch,
  startGame,
  timelineError,
  timelineLiveText,
  timelineNote,
  waitForBranches,
  waitForMirror,
  watchSessionTokens,
} from './support/app.js';

/** The alternatives the server sent with the last move. */
interface MoveResponseBody {
  readonly alternatives: readonly { readonly id: string; readonly san: string }[];
  readonly modelMove: { readonly san: string } | null;
}

/** Watch the move the server answered with. */
function watchMove(page: Page): { readonly body: () => MoveResponseBody | null } {
  let body: MoveResponseBody | null = null;
  page.on('response', (response) => {
    if (!response.url().endsWith('/api/move')) {
      return;
    }
    void response
      .json()
      .then((parsed) => {
        body = parsed as MoveResponseBody;
      })
      .catch(() => {
        body = null;
      });
  });
  return { body: () => body };
}

/** Play the first move of the game, which is enough for a decision. */
async function playFirstMove(page: Page): Promise<void> {
  await clickSquare(page, 'e2');
  await clickSquare(page, 'e4');
  await expect(page.locator('#history-list')).toContainText('a5');
  await waitForMirror(page, { e4: 'white-p' });
}

test.describe('the alternatives', () => {
  test('are listed with their preference values', async ({ page }) => {
    await startGame(page);
    await playFirstMove(page);

    const alternatives = await readAlternatives(page);
    expect(alternatives.length).toBeGreaterThan(0);

    for (const alternative of alternatives) {
      expect(alternative.san, 'an alternative has no move').not.toBe('');
      expect(alternative.preference).toMatch(/^\d+% preference$/);
    }
  });

  test('say that a preference is not a chance of winning', async ({ page }) => {
    await startGame(page);
    await playFirstMove(page);

    const note = await timelineNote(page);
    expect(note).toContain('not a chance of winning');
    expect(note).not.toMatch(/chance of winning(?!\.)/i);
  });

  test('are exactly the moves the model considered', async ({ page }) => {
    const watched = watchMove(page);
    await startGame(page);
    await playFirstMove(page);

    const body = watched.body();
    expect(body, 'the move response was not observed').not.toBeNull();

    const shown = await readAlternatives(page);
    expect(shown.map((alternative) => alternative.moveId)).toEqual(
      (body?.alternatives ?? []).map((alternative) => alternative.id),
    );
    expect(shown.map((alternative) => alternative.san)).toEqual(
      (body?.alternatives ?? []).map((alternative) => alternative.san),
    );

    // The move the model played is not offered as an alternative, and the
    // panel says how many other moves there were.
    expect(shown.map((alternative) => alternative.san)).not.toContain(body?.modelMove?.san);
    await expect.poll(async () => timelineLiveText(page)).toContain(
      `considered ${shown.length} other move`,
    );
  });

  test('a provider that returned no distribution says so, and shows no zeros', async ({ page }) => {
    // Every provider this deployment offers ranks the alternatives, so the
    // no-distribution answer is produced at the network boundary: the
    // request is answered with a decision that carries no ranking.
    await page.route('**/api/move', async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as {
        decision?: { hasProbabilities?: boolean } | null;
        alternatives?: { probability?: number }[];
      };
      if (body.decision !== null && body.decision !== undefined) {
        body.decision.hasProbabilities = false;
      }
      for (const alternative of body.alternatives ?? []) {
        alternative.probability = 0;
      }
      await route.fulfill({ response, json: body });
    });

    await startGame(page);
    await playFirstMove(page);

    const note = await timelineNote(page);
    expect(note).toContain('did not rank the alternatives');

    // No zeros are shown as if they were preferences.
    const alternatives = await readAlternatives(page);
    expect(alternatives.length).toBeGreaterThan(0);
    for (const alternative of alternatives) {
      expect(alternative.preference).toBe('');
    }
    await expect(page.locator('#status-detail')).toContainText('did not rank the alternatives');
  });
});

test.describe('a branch', () => {
  test('is created from an alternative the model considered', async ({ page }) => {
    await startGame(page);
    await playFirstMove(page);

    const alternatives = await readAlternatives(page);
    const chosen = alternatives[0];
    expect(chosen, 'the model considered no alternative').toBeDefined();

    await branchToAlternative(page, chosen?.moveId ?? '');

    // The branch is a line of its own: the alternative is played instead of
    // the move the model played.
    await expect(page.locator('#history-list')).toContainText(chosen?.san ?? '');

    const branches = await waitForBranches(page, 2);
    expect(branches).toHaveLength(2);
    expect(branches.filter((branch) => branch.active)).toHaveLength(1);
  });

  test('is listed with the move that led into it', async ({ page }) => {
    await startGame(page);
    await playFirstMove(page);

    const alternatives = await readAlternatives(page);
    const chosen = alternatives[0];
    await branchToAlternative(page, chosen?.moveId ?? '');

    const branches = await waitForBranches(page, 2);
    const branch = branches.find((candidate) => !candidate.branchId.startsWith('main'));
    expect(branch?.description).toContain(chosen?.san ?? '');
  });

  test('can be opened again, and the mainline can be opened again', async ({ page }) => {
    await startGame(page);
    await playFirstMove(page);

    const alternatives = await readAlternatives(page);
    const chosen = alternatives[0];
    await branchToAlternative(page, chosen?.moveId ?? '');
    await expect(page.locator('#history-list')).toContainText(chosen?.san ?? '');

    // Back to the mainline: the move the model played is on the board again.
    await returnToMainline(page);
    await expect(page.locator('#history-list')).toContainText('a5');

    // And into the branch again.
    const branches = await readBranches(page);
    const branch = branches.find((candidate) => !candidate.branchId.startsWith('main'));
    await selectBranch(page, branch?.branchId ?? '');
    await expect(page.locator('#history-list')).toContainText(chosen?.san ?? '');
  });

  test('keeps its own history, apart from the mainline', async ({ page }) => {
    await startGame(page);
    await playFirstMove(page);

    const alternatives = await readAlternatives(page);
    const first = alternatives[0];
    expect(first, 'the model considered no alternative').toBeDefined();

    // A branch of its own, with its own decision.
    await branchToAlternative(page, first?.moveId ?? '');
    await expect(page.locator('#history-list')).toContainText(first?.san ?? '');
    await waitForBranches(page, 2);

    await clickSquare(page, 'd2');
    await clickSquare(page, 'd4');
    await expect(page.locator('#history-list')).toContainText('d4');
    await waitForMirror(page, { d4: 'white-p' });

    const onBranch = await readAlternatives(page);
    const second = onBranch[0];
    expect(second, 'the model considered no alternative on the branch').toBeDefined();

    // A branch of that branch.
    await branchToAlternative(page, second?.moveId ?? '');
    await expect(page.locator('#history-list')).toContainText(second?.san ?? '');

    const branches = await waitForBranches(page, 3);
    expect(branches).toHaveLength(3);

    const firstBranch = branches.find((branch) => branch.description.includes(first?.san ?? ''));
    const secondBranch = branches.find((branch) => branch.description.includes(second?.san ?? ''));
    expect(firstBranch).toBeDefined();
    expect(secondBranch).toBeDefined();

    // The first branch has the line it was played on: the move the model
    // answered there, and not the alternative the branch was forked from.
    await selectBranch(page, firstBranch?.branchId ?? '');
    await expect(page.locator('#history-list')).toContainText(first?.san ?? '');
    await expect(page.locator('#history-list')).toContainText('d4');
    await expect(page.locator('#history-list')).not.toContainText(second?.san ?? '');

    // The second branch has its own line, which ends in the alternative.
    await selectBranch(page, secondBranch?.branchId ?? '');
    await expect(page.locator('#history-list')).toContainText('d4');
    await expect(page.locator('#history-list')).toContainText(second?.san ?? '');
  });

  test('is restored when the page is reloaded while it is showing', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#landing')).toBeVisible();
    // The player asked to be remembered on this tab, so the session token
    // survives the reload.
    await page.locator('#landing-keep-signed-in').check();
    await startGame(page);

    await playFirstMove(page);
    const alternatives = await readAlternatives(page);
    const chosen = alternatives[0];
    await branchToAlternative(page, chosen?.moveId ?? '');
    await expect(page.locator('#history-list')).toContainText(chosen?.san ?? '');

    await page.reload();

    // The game is reopened, and it is the branch that is showing.
    await expect(page.locator('#game')).toBeVisible();
    await expect(page.locator('#history-list')).toContainText(chosen?.san ?? '');

    const branches = await readBranches(page);
    expect(branches.length).toBeGreaterThan(1);
    expect(branches.filter((branch) => branch.active)).toHaveLength(1);
  });

  test('that is asked for twice does not fail', async ({ page }) => {
    // The first request really reaches the server — the branch is created —
    // and the answer is lost on the way back. The player asks again.
    let lost = false;
    await page.route('**/api/branch', async (route) => {
      if (lost) {
        await route.continue();
        return;
      }
      lost = true;
      await route.fetch();
      await route.abort('failed');
    });

    await startGame(page);
    await playFirstMove(page);

    const alternatives = await readAlternatives(page);
    const chosen = alternatives[0];

    await branchToAlternative(page, chosen?.moveId ?? '');
    await expect.poll(async () => timelineError(page)).not.toBe('');

    // The same request again: the server answers it from its record.
    await branchToAlternative(page, chosen?.moveId ?? '');

    await expect(page.locator('#history-list')).toContainText(chosen?.san ?? '');
    await expect.poll(async () => timelineError(page)).toBe('');

    // Exactly one branch was created: the retry did not fork a second one.
    const branches = await waitForBranches(page, 2);
    expect(branches).toHaveLength(2);
  });
});

test.describe('a branch the server refuses', () => {
  test('an alternative the model never considered', async ({ page }) => {
    const session = watchSessionTokens(page);
    await startGame(page);
    await playFirstMove(page);

    // The request is made exactly as the application would make it.
    const refused = await pageFetch<{ error?: { code?: string; message?: string } }>(
      page,
      '/api/branch',
      {
        method: 'POST',
        body: {
          gameId: session.gameId(),
          branchId: 'main',
          sessionToken: session.tokenFor('main'),
          moveId: 'a2a3',
          idempotencyKey: 'e2e-invalid-alternative-01',
        },
      },
    );

    expect(refused.status).toBe(422);
    expect(refused.body.error?.message ?? '').toMatch(/not one of the alternatives/i);
  });

  test('a token that belongs to another branch', async ({ page }) => {
    const session = watchSessionTokens(page);
    await startGame(page);
    await playFirstMove(page);

    const alternatives = await readAlternatives(page);
    await branchToAlternative(page, alternatives[0]?.moveId ?? '');
    await expect(page.locator('#history-list')).toContainText(alternatives[0]?.san ?? '');

    // The token of the branch is presented for the mainline: a token is
    // scoped to one branch, so it is refused.
    const branches = await readBranches(page);
    const branch = branches.find((candidate) => !candidate.branchId.startsWith('main'));
    const branchToken = session.tokenFor(branch?.branchId ?? '');
    expect(branchToken, 'the branch token was not observed').not.toBeNull();

    const refused = await pageFetch<{ error?: { code?: string } }>(
      page,
      `/api/game?gameId=${session.gameId() ?? ''}&branchId=main`,
      {
        method: 'GET',
        headers: { authorization: `Bearer ${branchToken ?? ''}` },
      },
    );
    expect(refused.status).toBe(401);
  });

  test('a branch created after the game is over', async ({ page }) => {
    const session = watchSessionTokens(page);
    await startGame(page);
    await playFirstMove(page);

    const alternatives = await readAlternatives(page);
    const chosen = alternatives[0];

    // The game is ended by the player resigning, which is the terminal state
    // the server records.
    await resign(page);

    const refused = await pageFetch<{ error?: { code?: string; message?: string } }>(
      page,
      '/api/branch',
      {
        method: 'POST',
        body: {
          gameId: session.gameId(),
          branchId: 'main',
          sessionToken: session.tokenFor('main'),
          moveId: chosen?.moveId ?? '',
          idempotencyKey: 'e2e-terminal-branch-01',
        },
      },
    );

    expect(refused.status).toBe(409);
    expect(refused.body.error?.code).toBe('game-over');
  });
});

/**
 * Resign the game through the interface.
 *
 * @throws Error when the deployment does not offer the resignation endpoint.
 */
async function resign(page: Page): Promise<void> {
  await page.locator('#resign-button').click();
  await expect(page.locator('#resign-confirm')).toBeVisible();
  await page.locator('#resign-confirm-button').click();

  const over = page.locator('#game-over');
  try {
    await over.waitFor({ state: 'visible', timeout: 10_000 });
  } catch {
    const error = (await page.locator('#error-text').textContent()) ?? '';
    if ((/resignation endpoint/i.exec(error)) !== null) {
      throw new Error(
        'the deployment does not offer POST /api/resign (the route answered 404), so the ' +
          'resignation cannot be exercised',
      );
    }
    throw new Error(`the game could not be resigned: ${error || 'the interface said nothing'}`);
  }
}
