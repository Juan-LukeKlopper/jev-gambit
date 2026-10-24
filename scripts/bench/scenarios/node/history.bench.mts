/**
 * Scenario: how long does it take to turn a game into a response?
 *
 * The Durable Object answers a state request with the whole line: the
 * history, the legal moves, the status and the timing. The handler builds
 * that object and serialises it to JSON, and the serialised body is also
 * what it stores in the idempotency record, so the work is done twice on
 * the turn path.
 *
 * The response shape below is the one the handler builds in
 * `worker/src/game/handler.ts` (`MoveResponse`), with the same fields and
 * the same order.
 */

import { createGame, type PlayedMove } from '../../../../packages/chess-core/src/index.js';
import { it } from 'vitest';

import { corpus } from '../../lib/corpus.mts';
import { measure } from '../../lib/measure.mts';
import { publishRecord } from '../../lib/writers.mts';

/**
 * The number of bytes a string occupies when it is encoded as UTF-8.
 *
 * `Buffer.byteLength()` would be the obvious way to write this, but
 * `@cloudflare/workers-types` declares a global `Buffer` as `any`, and the
 * Workers types are in scope here because the benchmark drives the real
 * Durable Object. `TextEncoder` is the standards-based equivalent, and it is
 * typed.
 */
function utf8Length(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

it('records the cost of copying the history out of the game', async () => {
  const built = corpus();
  const line = built.lines.find((candidate) => candidate.id === 'history-398');
  if (line === undefined) {
    throw new Error('the corpus has no line "history-398"');
  }
  const game = createGame(line.startFen);
  for (const move of line.moves) {
    game.move({
      from: move.from,
      to: move.to,
      ...(move.promotion === undefined ? {} : { promotion: move.promotion }),
    });
  }

  const record = await measure({
    id: 'rules.history.array-copy.398ply',
    title: 'Copy the history out of a 398-ply game',
    category: 'rules.history',
    unit: 'ms',
    description:
      'Take the history out of a 398-ply game the way the handler does: ' +
      '`[...plan.game.history()]`. `history()` already returns a copy, so ' +
      'this copies the array a second time.',
    runtime: 'node',
    warmup: 200,
    samples: 400,
    budgetMs: 30000,
    meta: { corpusLine: line.id, plies: line.moves.length },
    run: () => {
      const history: readonly PlayedMove[] = [...game.history()];
      if (history.length !== line.moves.length) {
        throw new Error('the history was not copied');
      }
    },
  });
  await publishRecord(record);
});

it('records the cost of building and serialising the response', async () => {
  const built = corpus();
  const line = built.lines.find((candidate) => candidate.id === 'history-398');
  if (line === undefined) {
    throw new Error('the corpus has no line "history-398"');
  }
  const game = createGame(line.startFen);
  for (const move of line.moves) {
    game.move({
      from: move.from,
      to: move.to,
      ...(move.promotion === undefined ? {} : { promotion: move.promotion }),
    });
  }

  const build = (): string => {
    const history = [...game.history()];
    const last = history[history.length - 1];
    const response = {
      contractVersion: 1,
      gameId: 'bench-game-00000000',
      branchId: 'main',
      sessionToken: 'v1.k1.eyJnYW1lSWQiOiJiZW5jaCIsImJyYW5jaElkIjoibWFpbiJ9.c2lnbmF0dXJl',
      ply: history.length,
      fen: game.fen,
      turn: game.turn,
      history,
      legalMoves: game.legalMoves(),
      humanMove: last,
      modelMove: last,
      decision: {
        id: 'dec-00000000',
        provider: 'mock',
        model: 'mock-deterministic',
        selectedId: 'e2e4',
        confidence: 0.42,
        alternatives: [],
      },
      alternatives: [],
      status: game.status,
      timing: { decisionMs: 1, totalMs: 2 },
    };
    return JSON.stringify(response);
  };

  const record = await measure({
    id: 'rules.history.response-serialise.398ply',
    title: 'Build and serialise the response for a 398-ply game',
    category: 'rules.history',
    unit: 'ms',
    description:
      'Build the `MoveResponse` the handler builds in `worker/src/game/handler.ts` ' +
      'for a 398-ply game and serialise it with `JSON.stringify`.',
    runtime: 'node',
    warmup: 30,
    samples: 200,
    budgetMs: 30000,
    meta: { corpusLine: line.id, plies: line.moves.length },
    run: () => {
      const body = build();
      if (body.length === 0) {
        throw new Error('the response was not serialised');
      }
    },
  });
  await publishRecord(record);

  const bytes = utf8Length(build());
  const size = await measure({
    id: 'rules.history.response-bytes.398ply',
    title: 'The size of the response for a 398-ply game',
    category: 'rules.history',
    unit: 'bytes',
    description:
      'The number of bytes the serialised `MoveResponse` occupies for a ' +
      '398-ply game. This is the payload the browser downloads and the body ' +
      'the Durable Object stores in its idempotency record.',
    runtime: 'node',
    warmup: 10,
    samples: 20,
    budgetMs: 30000,
    notes: [`The response body is ${bytes} bytes.`],
    meta: { corpusLine: line.id, plies: line.moves.length, responseBytes: bytes },
    run: () => {
      const body = build();
      if (body.length === 0) {
        throw new Error('the response was not serialised');
      }
    },
  });
  await publishRecord(size);
});
