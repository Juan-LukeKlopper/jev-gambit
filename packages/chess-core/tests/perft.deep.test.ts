/**
 * Perft - the exhaustive reference validation.
 *
 * This suite drives the package's public API to depth four across all six
 * standard reference positions. It takes tens of minutes, so it is excluded
 * from the `unit` project and from `pnpm check`.
 *
 * Run it with:
 *
 *     pnpm test:perft
 *
 * The counts are properties of the rules of chess, published by the chess
 * programming community. A failure here means the candidate set the server
 * offers to a decision model is wrong - which is the single most important
 * correctness property in this codebase.
 */

import { describe, expect, it } from 'vitest';

import { gameFor, perft, PERFT_REFERENCES } from './perft-harness.js';

const TIMEOUT_MS = 120 * 60 * 1000;

describe('perft (deep)', () => {
  for (const reference of PERFT_REFERENCES) {
    it(
      `matches the reference counts for ${reference.name} through depth 4`,
      () => {
        const game = gameFor(reference);
        for (const [index, expected] of reference.counts.slice(0, 4).entries()) {
          const depth = index + 1;
          expect(perft(game, depth), `${reference.name} at depth ${depth}`).toBe(expected);
        }
      },
      TIMEOUT_MS,
    );
  }
});
