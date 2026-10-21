/**
 * Branching: "what else would you have played?"
 *
 * After the model has moved, the server keeps the decision it made — the
 * move it played and the alternatives it considered — and the client can ask
 * the server to put the game on one of those alternatives instead. A branch
 * is a real line of play: the moves before the model's move, plus the chosen
 * alternative.
 *
 * These tests drive the real endpoint over HTTP, against the real Durable
 * Object. The properties they pin down are the ones the product depends on:
 *
 *  - a branch is built from an alternative the model actually considered,
 *    and from nothing else;
 *  - branching is free: the provider is not called, because the
 *    distribution is already on disk;
 *  - the branch is a playable line of its own, in the position its own moves
 *    produce;
 *  - a branch request is idempotent: the same request twice is one branch;
 *  - a request that asks for something the model never considered is a
 *    client mistake, and is refused.
 *
 * The session a branch belongs to is the session that asked for it: the
 * session identifier is fixed for the life of a game, and the token is
 * scoped to a branch. So the branch's token opens the branch, and the token
 * the client already held still opens the mainline. Both timelines stay
 * reachable.
 */

import { describe, expect, it } from 'vitest';

import { DEFAULT_POSITION, replayGame } from '@jevs-gambit/chess-core';
import type { ReplayMove } from '@jevs-gambit/chess-core';
import { branchResponseSchema, gameStateResponseSchema } from '@jevs-gambit/contracts';
import type { Alternative, MoveResponse, PlayedMove } from '@jevs-gambit/contracts';

import {
  createGame,
  expectErrorBody,
  expectStatus,
  newIdempotencyKey,
  readGameState,
  readGameStateOk,
  sessionOf,
  snapshotSession,
  submitBranch,
  submitMoveOk,
} from './support/api.js';
import { coordinatesOf } from './support/mock-line.js';
import { readTokenClaims, sessionIdOf } from './support/session-token.js';
import { withProviderTelemetry } from './support/telemetry.js';

/** The first alternative the model recorded. */
function firstAlternative(alternatives: readonly Alternative[]): Alternative {
  const alternative = alternatives[0];
  if (alternative === undefined) {
    throw new Error('the model recorded no alternatives');
  }
  return alternative;
}

/** The move the model played, which a branch must never contain. */
function playedModelMove(response: MoveResponse): PlayedMove {
  const modelMove = response.modelMove;
  if (modelMove === null) {
    throw new Error('the model did not move');
  }
  return modelMove;
}

/** The identifiers of a line of moves, oldest first. */
function moveIds(moves: readonly PlayedMove[]): string[] {
  return moves.map((move) => move.id);
}

/** The identifiers of a legal move set, sorted, so two sets can be compared. */
function sortedMoveIds(moves: readonly { readonly id: string }[]): string[] {
  return [...moves.map((move) => move.id)].sort();
}

describe('a branch created from an alternative the model considered', () => {
  it('is a line of the human move and the chosen alternative', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const move = await submitMoveOk(session, { from: 'e2', to: 'e4' });
    const modelMove = playedModelMove(move);
    const alternative = firstAlternative(move.alternatives);

    const response = await submitBranch(session, alternative.id);
    expectStatus(response, 200);
    const branch = branchResponseSchema.parse(response.body);

    // The response describes the same game, on a branch of its own.
    expect(branch.gameId).toBe(created.gameId);
    expect(branch.branchId).not.toBe('main');
    expect(branch.branchId.startsWith('b_')).toBe(true);

    // The line is the human's move and then the alternative — the move the
    // model actually played is not in it.
    expect(moveIds(branch.history)).toEqual(['e2e4', alternative.id]);
    expect(moveIds(branch.history)).not.toContain(modelMove.id);
    expect(branch.ply).toBe(2);
    expect(branch.humanMove.id).toBe(alternative.id);

    // The position is the one that line produces, re-derived from the rules
    // rather than read back from the server.
    const expectedLine: ReplayMove[] = [{ from: 'e2', to: 'e4' }, coordinatesOf(alternative.id)];
    const expected = replayGame(DEFAULT_POSITION, expectedLine);
    expect(branch.fen).toBe(expected.fen);
    expect(branch.turn).toBe(expected.turn);
    expect(sortedMoveIds(branch.legalMoves)).toEqual(sortedMoveIds(expected.legalMoves()));

    // The decision the branch was built from is the model's own, unchanged.
    const decision = branch.decision;
    if (decision === null) {
      throw new Error('the branch response carried no decision');
    }
    expect(decision.selectedId).toBe(modelMove.id);
    expect(decision.provider).toBe(move.decision?.provider);
    expect(decision.model).toBe(move.decision?.model);
    expect(decision.alternatives.map((alternative) => alternative.id)).toEqual(
      move.alternatives.map((alternative) => alternative.id),
    );
    expect(branch.alternatives.map((alternative) => alternative.id)).toEqual(
      move.alternatives.map((alternative) => alternative.id),
    );
  });

  it('costs nothing: the provider is not called', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const move = await submitMoveOk(session, { from: 'e2', to: 'e4' });
    const alternative = firstAlternative(move.alternatives);

    // The alternatives were already on disk, so the branch needs no
    // inference — and spends no money.
    const attempt = await withProviderTelemetry(async () => submitBranch(session, alternative.id));

    expectStatus(attempt.value, 200);
    expect(attempt.telemetry.providerCalls).toBe(0);
    expect(attempt.telemetry.providerRequestIds).toEqual([]);
    expect(attempt.telemetry.providerOutboundCalls).toBe(0);
  });

  it('leaves the original line alone', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const move = await submitMoveOk(session, { from: 'e2', to: 'e4' });
    const modelMove = playedModelMove(move);
    const alternative = firstAlternative(move.alternatives);

    // The mainline, as the server reports it before the branch.
    const before = await readGameStateOk({ ...session, sessionToken: move.sessionToken });
    expect(before.branchId).toBe('main');
    expect(before.ply).toBe(2);
    expect(moveIds(before.history)).toEqual([move.humanMove.id, modelMove.id]);

    const response = await submitBranch(session, alternative.id);
    const branch = branchResponseSchema.parse(response.body);

    // The branch is a *new* line: it shares the mainline's prefix and
    // diverges exactly where the model played. The mainline's own moves are
    // not carried into it, and the move the model played is not in it.
    expect(moveIds(branch.history)).toEqual([move.humanMove.id, alternative.id]);
    expect(moveIds(branch.history)).not.toContain(modelMove.id);

    // The decision the mainline recorded is the one the branch is built
    // from, and it is carried forward unchanged: branching does not rewrite
    // what the model decided.
    const decision = branch.decision;
    if (decision === null) {
      throw new Error('the branch response carried no decision');
    }
    expect(decision.selectedId).toBe(modelMove.id);
    expect(decision.alternatives.map((alternative) => alternative.id)).toEqual(
      move.alternatives.map((alternative) => alternative.id),
    );
  });

  // The mainline has to stay reachable: a player who branches away and
  // wants to look at the line the model actually played must be able to go
  // back to it.
  //
  // The session identifier is fixed for the life of a game, and the token is
  // scoped to a branch. The branch's token therefore opens the *branch*, and
  // the token the client already held — the one the branch superseded —
  // still opens the *mainline*.
  it('keeps the original line reachable', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const move = await submitMoveOk(session, { from: 'e2', to: 'e4' });
    const modelMove = playedModelMove(move);
    const alternative = firstAlternative(move.alternatives);

    const before = await readGameStateOk({ ...session, sessionToken: move.sessionToken });
    expect(moveIds(before.history)).toEqual([move.humanMove.id, modelMove.id]);

    const response = await submitBranch(session, alternative.id);
    const branch = branchResponseSchema.parse(response.body);

    // The client holds two tokens by now: the one the branch superseded, and
    // the one the branch handed back. The earlier one still opens the
    // mainline.
    const mainline = await readGameState({
      ...session,
      branchId: 'main',
      sessionToken: move.sessionToken,
    });
    expectStatus(mainline, 200);

    // The branch's own token does not: it is scoped to the branch, and a
    // token for another branch of the same game is refused.
    const mainlineWithBranchToken = await readGameState({
      ...session,
      branchId: 'main',
      sessionToken: branch.sessionToken,
    });
    expectErrorBody(mainlineWithBranchToken, 'unauthorized', 401);

    const state = gameStateResponseSchema.parse(mainline.body);
    expect(state.ply).toBe(before.ply);
    expect(moveIds(state.history)).toEqual(moveIds(before.history));
    expect(moveIds(state.history)).toContain(modelMove.id);
  });
});

describe('a branch request the server refuses', () => {
  it('refuses a move the model never considered', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const move = await submitMoveOk(session, { from: 'e2', to: 'e4' });
    const modelMove = playedModelMove(move);

    // The candidate set the model was offered is the complete legal move
    // set, so a well-formed move that was never offered is one that is not
    // legal in that position at all.
    const neverConsidered = 'a1a8';
    expect(move.alternatives.map((alternative) => alternative.id)).not.toContain(neverConsidered);

    const attempt = await withProviderTelemetry(async () => submitBranch(session, neverConsidered));

    // It is a client mistake, and the contract says so.
    expectErrorBody(attempt.value, 'invalid-provider-selection', 422);
    expect(attempt.telemetry.providerCalls).toBe(0);

    // Nothing changed.
    const state = await readGameStateOk(session);
    expect(state.ply).toBe(2);
    expect(moveIds(state.history)).toEqual([move.humanMove.id, modelMove.id]);
  });

  it('refuses to branch from a branch with no decision', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    // No move has been played, so the model has not decided anything and
    // there is nothing to branch from.
    const attempt = await withProviderTelemetry(async () => submitBranch(session, 'e7e5'));

    expectErrorBody(attempt.value, 'invalid-provider-selection', 422);
    expect(attempt.telemetry.providerCalls).toBe(0);

    // And the game is untouched.
    const state = await readGameStateOk(session);
    expect(state.ply).toBe(0);
    expect(state.history.length).toBe(0);
  });
});

describe('the session after a branch', () => {
  it('carries a current token, and the new branch can be played on', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const move = await submitMoveOk(session, { from: 'e2', to: 'e4' });
    const alternative = firstAlternative(move.alternatives);

    const response = await submitBranch(session, alternative.id);
    const branch = branchResponseSchema.parse(response.body);

    // The token the branch handed back is scoped to the branch it created.
    expect(readTokenClaims(branch.sessionToken).branchId).toBe(branch.branchId);

    // It is current: it opens the new branch.
    const onBranch = {
      ...session,
      branchId: branch.branchId,
      sessionToken: branch.sessionToken,
    };
    const state = await readGameStateOk(onBranch);
    expect(state.branchId).toBe(branch.branchId);
    expect(state.ply).toBe(2);
    expect(moveIds(state.history)).toEqual(moveIds(branch.history));

    // And it names the session the game has now.
    expect(sessionIdOf(state.sessionToken)).toBe(sessionIdOf(branch.sessionToken));

    // The branch is a playable line: the next move is accepted on it.
    const next = branch.legalMoves[0];
    if (next === undefined) {
      throw new Error('the branch has no legal move');
    }
    const played = await submitMoveOk(onBranch, {
      from: next.from,
      to: next.to,
      promotion: next.promotion,
    });
    expect(played.branchId).toBe(branch.branchId);
    expect(played.ply).toBe(4);
    expect(moveIds(played.history).slice(0, branch.history.length)).toEqual(
      moveIds(branch.history),
    );
    expect(played.history[branch.history.length]?.id).toBe(next.id);
  });

  // The server re-mints the token on every state change, but the session is
  // the client's own: the branch belongs to the session that asked for it.
  //
  // The session identifier is fixed for the life of a game, and the token is
  // scoped to a branch — so the token the branch hands back names the same
  // session as the request that created it, and opens the branch rather
  // than the mainline.
  it('names the session that made the request', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const move = await submitMoveOk(session, { from: 'e2', to: 'e4' });
    const alternative = firstAlternative(move.alternatives);

    const response = await submitBranch(session, alternative.id);
    const branch = branchResponseSchema.parse(response.body);

    expect(sessionIdOf(branch.sessionToken)).toBe(sessionIdOf(move.sessionToken));
  });
});

describe('the same branch request, twice', () => {
  it('creates one branch, and calls no provider', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const move = await submitMoveOk(session, { from: 'e2', to: 'e4' });
    const alternative = firstAlternative(move.alternatives);

    const key = newIdempotencyKey();
    // The repeat is the same request, so it carries the token the first
    // attempt carried.
    const repeat = snapshotSession(session);

    const attempt = await withProviderTelemetry(async () => {
      const first = await submitBranch(session, alternative.id, key);
      const second = await submitBranch(repeat, alternative.id, key);
      return { first, second };
    });

    expectStatus(attempt.value.first, 200);
    expectStatus(attempt.value.second, 200);

    const first = branchResponseSchema.parse(attempt.value.first.body);
    const second = branchResponseSchema.parse(attempt.value.second.body);

    // One branch, not two: the repeat is answered from the record.
    expect(second.branchId).toBe(first.branchId);
    expect(second.ply).toBe(first.ply);
    expect(second.fen).toBe(first.fen);
    expect(moveIds(second.history)).toEqual(moveIds(first.history));

    // The replayed response carries a current token, so the client that lost
    // the first response can carry on.
    expect(sessionIdOf(second.sessionToken)).toBe(sessionIdOf(first.sessionToken));

    // And neither attempt reached the provider.
    expect(attempt.telemetry.providerCalls).toBe(0);
    expect(attempt.telemetry.providerRequestIds).toEqual([]);
  });
});
