/**
 * A complete exchange: the human plays a move, the model answers, and the
 * server's answers agree with each other and with the rules.
 *
 * The point of these assertions is that the *server* is authoritative. Every
 * position the server reports is re-derived here with `chess-core`, from the
 * history the server itself returned. If the server's position, its legal
 * move set or its history disagreed with the rules, these tests would fail.
 */

import { describe, expect, it } from 'vitest';

import { createGame, readGameStateOk, sessionOf, submitMoveOk } from './support/api.js';
import { replayHistory } from './support/mock-line.js';

describe('a human move and the model reply', () => {
  it('returns both moves, and a position consistent with the history', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const response = await submitMoveOk(session, { from: 'e2', to: 'e4' });

    // The human's move.
    expect(response.humanMove.id).toBe('e2e4');
    expect(response.humanMove.from).toBe('e2');
    expect(response.humanMove.to).toBe('e4');

    // The model's move.
    expect(response.modelMove).not.toBeNull();
    expect(response.modelMove?.from).toBeDefined();
    expect(response.modelMove?.to).toBeDefined();

    // The counters.
    expect(response.ply).toBe(2);
    expect(response.history.length).toBe(2);
    expect(response.history[0]?.id).toBe('e2e4');
    expect(response.history[1]?.id).toBe(response.modelMove?.id);
    expect(response.turn).toBe('white');
    expect(response.status.over).toBe(false);
    expect(response.decision?.selectedId).toBe(response.modelMove?.id);

    // The position is exactly the one the recorded history produces.
    const replayed = replayHistory(created.fen, response.history);
    expect(replayed.fen).toBe(response.fen);

    // And so is the legal move set.
    expect([...response.legalMoves.map((move) => move.id)].sort()).toEqual(
      [...replayed.legalMoves().map((move) => move.id)].sort(),
    );
  });

  it('leaves GET /api/game consistent with the last move response', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const response = await submitMoveOk(session, { from: 'e2', to: 'e4' });
    const current = { ...session, sessionToken: response.sessionToken };

    const state = await readGameStateOk(current);
    expect(state.contractVersion).toBe(response.contractVersion);
    expect(state.gameId).toBe(response.gameId);
    expect(state.branchId).toBe(response.branchId);
    expect(state.fen).toBe(response.fen);
    expect(state.turn).toBe(response.turn);
    expect(state.ply).toBe(response.ply);
    expect(state.status).toEqual(response.status);
    expect(state.history.map((move) => move.id)).toEqual(response.history.map((move) => move.id));
    expect([...state.legalMoves.map((move) => move.id)].sort()).toEqual(
      [...response.legalMoves.map((move) => move.id)].sort(),
    );
  });
});
