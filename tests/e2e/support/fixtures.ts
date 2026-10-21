/**
 * The test fixture.
 *
 * The suite fails on any unexpected console error: a page that logs an
 * error has failed, whatever the assertions say. The error-handling tests
 * deliberately provoke server failures, and the browser logs those as
 * console errors, so they opt out with `test.use({ allowConsoleErrors: true })`.
 */

import { test as base, expect } from '@playwright/test';

export interface ConsoleFixtures {
  /** The console errors the page produced while the test ran. */
  consoleErrors: string[];
  /** Whether console errors are expected in this test. */
  allowConsoleErrors: boolean;
}

export const test = base.extend<ConsoleFixtures>({
  allowConsoleErrors: [false, { option: true }],

  consoleErrors: async ({ page, allowConsoleErrors }, use) => {
    const errors: string[] = [];

    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(message.text());
      }
    });
    page.on('pageerror', (error) => {
      errors.push(`uncaught error: ${error.message}`);
    });

    await use(errors);

    if (!allowConsoleErrors) {
      expect(errors, 'the page logged errors').toEqual([]);
    }
  },
});

export { expect };
