/**
 * Perft — the fast subset that runs on every commit.
 *
 * Depth one and two across all six standard reference positions, plus depth
 * three on the two cheapest of them. The exhaustive depth-four run lives in
 * `perft.deep.test.ts` and is executed by `pnpm test:perft`, because driving
 * the public API at depth four takes tens of minutes and does not belong in a
 * per-commit gate.
 */

import { describe, expect, it } from 'vitest';

import { gameFor, perft, PERFT_REFERENCES } from './perft-harness.js';

const TIMEOUT_MS = 120_000;

describe('perft (fast subset)', () => {
  for (const reference of PERFT_REFERENCES) {
    it(
      `matches the reference counts for ${reference.name} at depth 1 and 2`,
      () => {
        const game = gameFor(reference);
        expect(perft(game, 1), `${reference.name} at depth 1`).toBe(reference.counts[0]);
        expect(perft(game, 2), `${reference.name} at depth 2`).toBe(reference.counts[1]);
      },
      TIMEOUT_MS,
    );
  }

  for (const reference of PERFT_REFERENCES.filter(
    (candidate) => candidate.name === 'startpos' || candidate.name === 'position 3',
  )) {
    it(
      `matches the reference count for ${reference.name} at depth 3`,
      () => {
        const game = gameFor(reference);
        expect(perft(game, 3), `${reference.name} at depth 3`).toBe(reference.counts[2]);
      },
      TIMEOUT_MS,
    );
  }
});
