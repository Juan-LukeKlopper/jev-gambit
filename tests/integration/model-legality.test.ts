/**
 * The model's move is always one of the moves the server offered.
 *
 * This is the product's central safety property (ADR-003): a model may only
 * *choose* from a candidate set the server generated, and the server applies
 * the move it looked up — never one it reconstructed from what the provider
 * said. The property is checked here from the outside: the legal set is
 * re-derived locally with `chess-core`, and the model's answer has to be in
 * it.
 */

import { describe, expect, it } from 'vitest';

import { createGame, sessionOf, submitMoveOk } from './support/api.js';
import { predictMockMove, replayHistory } from './support/mock-line.js';

/** A handful of ordinary opening moves, played one after another. */
const OPENING: readonly { readonly from: string; readonly to: string }[] = [
  { from: 'e2', to: 'e4' },
  { from: 'd2', to: 'd4' },
  { from: 'g1', to: 'f3' },
  { from: 'b1', to: 'c3' },
  { from: 'f1', to: 'b5' },
];

describe('the model only ever plays a legal move', () => {
  it('plays a move from the legal set, in every position it is offered', async () => {
    const created = await createGame({ provider: 'mock' });
    let session = sessionOf(created);
    let response = await submitMoveOk(session, { from: 'e2', to: 'e4' });
    session = { ...session, sessionToken: response.sessionToken };

    for (const move of OPENING.slice(1)) {
      // The human's move has to be legal in the position that is on the
      // board; otherwise the server is right to refuse it and this test
      // would be measuring the wrong thing.
      const before = replayHistory(created.fen, response.history);
      const legalBefore = before.legalMoves().map((candidate) => candidate.id);
      expect(legalBefore).toContain(`${move.from}${move.to}`);

      response = await submitMoveOk(session, { from: move.from, to: move.to });
      session = { ...session, sessionToken: response.sessionToken };

      // The position the model was offered: everything but its own move.
      const offered = replayHistory(created.fen, response.history.slice(0, -1));
      const offeredIds = offered.legalMoves().map((candidate) => candidate.id);

      expect(response.modelMove).not.toBeNull();
      expect(offeredIds).toContain(response.modelMove?.id);

      // The decision summary names the same move.
      expect(response.decision?.selectedId).toBe(response.modelMove?.id);

      // Every alternative the model considered was a legal move too.
      for (const alternative of response.alternatives) {
        expect(offeredIds).toContain(alternative.id);
      }
    }
  });

  it('is deterministic: the same position produces the same answer', async () => {
    // The mock provider is deterministic by design, and the terminal-position
    // plan depends on it. This asserts that the server's answer really is
    // the one the local model predicts.
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const response = await submitMoveOk(session, { from: 'e2', to: 'e4' });
    const offered = replayHistory(created.fen, response.history.slice(0, -1));

    expect(response.modelMove?.id).toBe(predictMockMove(offered));
  });
});
