/**
 * The landing screen: the choice of opponent.
 *
 * The application does not hard-code a provider. It asks the deployment
 * what it can serve (`GET /api/providers`) and shows the player exactly
 * that, so these tests read the deployment's own answer and check that the
 * interface offers it - and that a provider which cannot be played here is
 * explained rather than silently offered.
 *
 * The free demo is chosen **through the interface**. Nothing here rewrites a
 * request: the browser asks for the provider the player picked, and the
 * server's own answer is what the test reads.
 */

import { expect, test } from './support/fixtures.js';
import {
  DEMO_OPTION_ID,
  openApp,
  readProviderOptions,
  readProviders,
  selectDemoProvider,
  selectOption,
  startGame,
} from './support/app.js';

test.describe('the landing screen', () => {
  test('offers the providers the deployment actually advertises', async ({ page }) => {
    await openApp(page);

    const deployment = await readProviders(page);
    expect(deployment.providers.length).toBeGreaterThan(0);

    const options = await readProviderOptions(page);
    const unavailable = await page.locator('#landing-unavailable').textContent();

    for (const provider of deployment.providers) {
      const offered = options.some((option) => option.id.endsWith(`:${provider.id}`));
      const explained = (unavailable ?? '').includes(provider.label);
      expect(
        offered || explained,
        `the deployment offers ${provider.label}, but the interface neither offers it nor explains why it cannot be played`,
      ).toBe(true);
    }
  });

  test('names every provider by the label the deployment gave it', async ({ page }) => {
    await openApp(page);

    const deployment = await readProviders(page);
    const options = await readProviderOptions(page);
    const titles = options.map((option) => option.title).join(' | ');

    for (const provider of deployment.providers) {
      const offered = options.some((option) => option.id.endsWith(`:${provider.id}`));
      if (!offered) {
        continue;
      }
      expect(titles, `the option for ${provider.id} does not name the provider`).toContain(
        provider.label,
      );
    }
  });

  test('the free demo needs no credential and can be played', async ({ page }) => {
    await openApp(page);

    await selectDemoProvider(page);

    // No key was asked for, and the button works.
    await expect(page.locator('#landing-byok')).toBeHidden();
    await expect(page.locator('#play-button')).toBeEnabled();

    await page.locator('#play-button').click();

    await expect(page.locator('#game')).toBeVisible();
    await expect(page.locator('#board-canvas canvas')).toBeVisible();
  });

  test('the demo is offered as the free deterministic mock it is', async ({ page }) => {
    await openApp(page);

    const options = await readProviderOptions(page);
    const demo = options.find((option) => option.id === DEMO_OPTION_ID);
    expect(demo, 'the deployment does not offer the free demo').toBeDefined();
    expect(demo?.badge).toBe('Free');
    expect(demo?.description ?? '').toMatch(/mock/i);

    await startGame(page);

    // The interface names the model that is actually playing: the mock.
    await expect(page.locator('#opponent-note')).toContainText(/mock/i);
    await expect(page.locator('#opponent-note')).not.toContainText(/Jev \(TypeSafe\)/);
  });
});

test.describe('choosing a provider', () => {
  test('changes what the landing screen offers', async ({ page }) => {
    await openApp(page);

    const options = await readProviderOptions(page);
    const byok = options.filter((option) => option.id.startsWith('byok:'));
    const accountId = options.find((option) => option.id.endsWith(':clef'));

    // The free demo asks for nothing.
    await selectDemoProvider(page);
    await expect(page.locator('#landing-byok')).toBeHidden();
    await expect(page.locator('#landing-account-id-field')).toBeHidden();

    // A provider that takes a visitor's key asks for one.
    const jev = byok.find((option) => option.id.endsWith(':jev'));
    expect(jev, 'the deployment does not offer Jev').toBeDefined();
    await selectOption(page, jev?.id ?? '');
    await expect(page.locator('#landing-byok')).toBeVisible();
    await expect(page.locator('#landing-api-key')).toBeVisible();

    // A provider that also needs an account identifier asks for that too.
    if (accountId !== undefined) {
      await selectOption(page, accountId.id);
      await expect(page.locator('#landing-account-id-field')).toBeVisible();
      await expect(page.locator('#landing-account-id')).toBeVisible();
    }
  });

  test('a provider that cannot be played without a credential says so', async ({ page }) => {
    await openApp(page);

    const options = await readProviderOptions(page);
    const jev = options.find((option) => option.id.endsWith(':jev'));
    expect(jev, 'the deployment does not offer Jev').toBeDefined();

    await selectOption(page, jev?.id ?? '');

    // The interface explains why it cannot be played, in words. No code is
    // asserted: the promise is that the player is told.
    await expect(page.locator('#play-button')).toBeDisabled();
    await expect(page.locator('#landing-note')).not.toBeEmpty();
    await expect(page.locator('#landing-note')).toHaveText(/key/i);
    await expect(page.locator('#landing-note')).toContainText('Jev (TypeSafe)');
  });

  test('offers the alternatives when a provider cannot be played', async ({ page }) => {
    await openApp(page);

    const options = await readProviderOptions(page);
    const jev = options.find((option) => option.id.endsWith(':jev'));
    await selectOption(page, jev?.id ?? '');
    await expect(page.locator('#play-button')).toBeDisabled();

    // The alternatives are still on screen, and one of them works.
    const alternatives = await readProviderOptions(page);
    expect(alternatives.length).toBeGreaterThan(1);

    await selectDemoProvider(page);
    await expect(page.locator('#play-button')).toBeEnabled();
    await page.locator('#play-button').click();
    await expect(page.locator('#game')).toBeVisible();
  });

  test('the key field is emptied as soon as the key is accepted', async ({ page }) => {
    await openApp(page);

    const options = await readProviderOptions(page);
    const jev = options.find((option) => option.id.endsWith(':jev'));
    await selectOption(page, jev?.id ?? '');

    await page.locator('#landing-api-key').fill('a-key-for-the-test-only');
    await page.locator('#landing-byok button[type="submit"]').click();

    // The browser keeps no copy of the key.
    await expect(page.locator('#landing-api-key')).toHaveValue('');
    await expect(page.locator('#landing-byok-status')).toContainText(/held in this tab/i);
  });
});

test.describe("choosing Jev's style", () => {
  test('updates the note and is sent when a game is created', async ({ page }) => {
    await openApp(page);

    await expect(page.locator('#landing-style-balanced')).toBeChecked();
    await page.locator('#landing-style-defensive').check();
    await expect(page.locator('#landing-style-note')).toContainText(/protects the king/i);
    await page.locator('#landing-style-aggressive').check();
    await expect(page.locator('#landing-style-note')).toContainText(/checks, captures/i);

    await selectDemoProvider(page);
    const request = page.waitForRequest(
      (candidate) =>
        candidate.method() === 'POST' && new URL(candidate.url()).pathname === '/api/game',
    );
    await page.locator('#play-button').click();
    const sent = await request;
    expect(sent.postDataJSON()).toMatchObject({
      provider: 'mock',
      style: 'aggressive',
    });
    await expect(page.locator('#game')).toBeVisible();
  });
});
