/**
 * A resignation ends the game (Phase 2 acceptance: "restart and resign work").
 *
 * The contract has always declared a `resignation` termination kind; nothing
 * produced one. These tests cover the endpoint that does:
 *
 *  - a successful resignation ends the game with the right result, winner
 *    and termination;
 *  - the session token rotates, exactly as a move's does;
 *  - the move history and the PGN export stay correct;
 *  - a token scoped to another game, or to another branch, is refused;
 *  - a game that is already over cannot be resigned;
 *  - **no provider is called** and the deployment's paid budget is untouched;
 *  - the game is still readable afterwards, with the new token.
 *
 * The tests run against the **real Durable Object**, through the context the
 * harness in `do-harness.ts` builds.
 */

import { describe, expect, it } from 'vitest';
import { replayGame, DEFAULT_POSITION } from '@jevs-gambit/chess-core';
import {
  gameStateResponseSchema,
  resignRequestSchema,
  type CreateGameResponse,
  type ErrorResponse,
  type GameStatus,
  type GameStateResponse,
  type MoveResponse,
} from '@jevs-gambit/contracts';

import { createApp, type App } from '../../app.js';
import { createGameHost, type GameHost, type GameObject } from './do-harness.js';
import { readJson, SCHOLARS_MATE } from './helpers.js';

/** The execution context the application is given. */
const executionContext = {
  waitUntil: (): void => undefined,
  passThroughOnException: (): void => undefined,
} as unknown as ExecutionContext;

/** A game, as the client sees it. */
interface TestGame {
  readonly object: GameObject;
  readonly gameId: string;
  readonly sessionId: string;
  readonly sessionToken: string;
}

/** Creates a game and returns the Durable Object that owns it. */
async function createGame(host: GameHost, gameId: string): Promise<TestGame> {
  const object = host.objectFor(gameId);
  const response = await object.fetch('/internal/create', {
    requestId: `req-create-${gameId}`,
    gameId,
    provider: 'mock',
    humanColor: 'white',
  });
  expect(response.status).toBe(200);
  const created = await readJson<CreateGameResponse>(response);
  const claims = await host.tokens.verify(created.sessionToken);
  return { object, gameId, sessionId: claims.sessionId, sessionToken: created.sessionToken };
}

/** Plays the human's first move and returns the model's reply. */
async function playFirstMove(game: TestGame): Promise<MoveResponse> {
  const response = await game.object.fetch('/internal/move', {
    requestId: 'req-move-00000001',
    gameId: game.gameId,
    branchId: 'main',
    sessionId: game.sessionId,
    idempotencyKey: 'idem-resign-move-01',
    move: { from: 'e2', to: 'e4' },
  });
  expect(response.status).toBe(200);
  return readJson<MoveResponse>(response);
}

/** Resigns through the Durable Object's own protocol. */
function resign(
  game: TestGame,
  options: { readonly branchId?: string; readonly sessionId?: string } = {},
): Promise<Response> {
  return game.object.fetch('/internal/resign', {
    requestId: 'req-resign-0001',
    gameId: game.gameId,
    branchId: options.branchId ?? 'main',
    sessionId: options.sessionId ?? game.sessionId,
  });
}

/** Resigns through the public route, as the browser does. */
function resignViaRoute(
  host: GameHost,
  body: { readonly gameId: string; readonly branchId: string; readonly sessionToken: string },
): Promise<Response> {
  const request = new Request('https://game.test/api/resign', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return appFor(host).fetch(request, executionContext);
}

/** Reads the game state through the public route, with a bearer token. */
function readStateViaRoute(
  host: GameHost,
  query: { readonly gameId: string; readonly branchId: string },
  sessionToken: string,
): Promise<Response> {
  const url = new URL(
    `https://game.test/api/game?gameId=${encodeURIComponent(query.gameId)}&branchId=${encodeURIComponent(query.branchId)}`,
  );
  const request = new Request(url, {
    method: 'GET',
    headers: { authorization: `Bearer ${sessionToken}` },
  });
  return appFor(host).fetch(request, executionContext);
}

/** The application under test. */
function appFor(host: GameHost): App {
  return createApp(host.env);
}

/**
 * The PGN result token for a result.
 *
 * Section 8.2.6 of the PGN specification: `1-0`, `0-1`, `1/2-1/2` or `*`.
 * The browser's PGN export derives this token from the server's
 * `status.result`, which is why the server has to report the winner.
 */
function pgnResultToken(result: GameStatus['result']): string {
  switch (result) {
    case 'white':
      return '1-0';
    case 'black':
      return '0-1';
    case 'draw':
      return '1/2-1/2';
    default:
      return '*';
  }
}

/** Lets the millisecond clock advance, so a re-minted token differs. */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(() => resolve(), ms);
  });
}

describe('resigning', () => {
  it('ends the game with the opponent as the winner', async () => {
    const host = createGameHost();
    const game = await createGame(host, 'g_resign00000001');
    await playFirstMove(game);

    const response = await resign(game);
    expect(response.status).toBe(200);
    const body = await readJson<GameStateResponse>(response);

    // The answer is the ordinary game-state shape, with the game's style.
    expect(gameStateResponseSchema.safeParse(body).success).toBe(true);
    expect(body.style).toBe('balanced');

    expect(body.status.over).toBe(true);
    // The human played white, so the model wins.
    expect(body.status.result).toBe('black');
    expect(body.status.termination).toEqual({
      kind: 'resignation',
      automatic: false,
      winner: 'black',
    });

    // The resignation is in the authoritative state, not only in the answer.
    const resignation = game.object.state()?.branches.main?.resignation;
    expect(resignation?.resignedBy).toBe('white');
    expect(resignation?.winner).toBe('black');
    expect(typeof resignation?.recordedAt).toBe('number');
  });

  it('rotates the session token', async () => {
    const host = createGameHost();
    const game = await createGame(host, 'g_resignrotate001');
    const move = await playFirstMove(game);

    await sleep(5);
    const response = await resign(game);
    const body = await readJson<GameStateResponse>(response);

    expect(body.sessionToken).not.toBe(move.sessionToken);

    // The session itself survives: the token is rotated, not the identity.
    const claims = await host.tokens.verify(body.sessionToken);
    expect(claims.sessionId).toBe(game.sessionId);
    expect(claims.gameId).toBe(game.gameId);
    expect(claims.branchId).toBe('main');
  });

  it('leaves the move history and the PGN export correct', async () => {
    const host = createGameHost();
    const game = await createGame(host, 'g_resignpgn00001');
    const move = await playFirstMove(game);

    const response = await resign(game);
    const body = await readJson<GameStateResponse>(response);

    // The resignation is not a move: the history is the line that was played.
    expect(body.history.map((played) => played.id)).toEqual(['e2e4', move.modelMove?.id ?? '']);
    expect(body.ply).toBe(2);

    // The export is rebuilt from that history ...
    const movetext = replayGame(
      DEFAULT_POSITION,
      body.history.map((played) => ({
        from: played.from,
        to: played.to,
        ...(played.promotion === undefined ? {} : { promotion: played.promotion }),
      })),
    ).pgn();
    expect(movetext).toContain('1. e4');

    // ... and its result token is the server's, so the file ends with the
    // winner's token and not with a draw.
    expect(body.status.result).not.toBe('draw');
    expect(pgnResultToken(body.status.result)).toBe('0-1');
  });

  it('calls no provider and spends no budget', async () => {
    const host = createGameHost();
    const game = await createGame(host, 'g_resignbudget001');
    await playFirstMove(game);

    const reservationsBefore = host.guard.reservations;
    const releasesBefore = host.guard.releases;
    const budgetBefore = game.object.state()?.budget.used ?? 0;

    const response = await resign(game);
    expect(response.status).toBe(200);

    // The inference guard was not consulted at all: there was no provider
    // call to pay for.
    expect(host.guard.reservations).toBe(reservationsBefore);
    expect(host.guard.releases).toBe(releasesBefore);

    // And the deployment's paid budget did not move.
    expect(game.object.state()?.budget.used).toBe(budgetBefore);
  });

  it('leaves the game readable with the new token', async () => {
    const host = createGameHost();
    const game = await createGame(host, 'g_resignreadable01');
    await playFirstMove(game);

    const response = await resign(game);
    const body = await readJson<GameStateResponse>(response);

    const read = await readStateViaRoute(
      host,
      { gameId: game.gameId, branchId: 'main' },
      body.sessionToken,
    );
    expect(read.status).toBe(200);
    const state = await readJson<GameStateResponse>(read);
    expect(state.status.over).toBe(true);
    expect(state.status.result).toBe('black');
    expect(state.status.termination?.kind).toBe('resignation');
    expect(state.history).toEqual(body.history);
  });
});

describe('refusing a resignation', () => {
  it('refuses a body that does not match the contract', async () => {
    const host = createGameHost();
    const game = await createGame(host, 'g_resignschema0001');

    // The request the browser sends is exactly the contract's shape.
    const parsed = resignRequestSchema.safeParse({
      gameId: game.gameId,
      branchId: 'main',
      sessionToken: game.sessionToken,
    });
    expect(parsed.success).toBe(true);

    // And the schema is strict: an unexpected field is refused rather than
    // ignored.
    const request = new Request('https://game.test/api/resign', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        gameId: game.gameId,
        branchId: 'main',
        sessionToken: game.sessionToken,
        somethingElse: true,
      }),
    });
    const response = await appFor(host).fetch(request, executionContext);
    expect(response.status).toBe(400);
    const error = await readJson<ErrorResponse>(response);
    expect(error.error.code).toBe('bad-request');
    expect(game.object.state()?.branches.main?.resignation).toBeNull();
  });

  it('refuses a token that belongs to another game', async () => {
    const host = createGameHost();
    const gameA = await createGame(host, 'g_resignscope0001');
    const gameB = await createGame(host, 'g_resignscope0002');

    // A token minted for game A, presented for game B.
    const response = await resignViaRoute(host, {
      gameId: gameB.gameId,
      branchId: 'main',
      sessionToken: gameA.sessionToken,
    });

    expect(response.status).toBe(401);
    const error = await readJson<ErrorResponse>(response);
    expect(error.error.code).toBe('unauthorized');

    // Nothing was changed.
    expect(gameB.object.state()?.branches.main?.resignation).toBeNull();
  });

  it('refuses a token that belongs to another branch', async () => {
    const host = createGameHost();
    const game = await createGame(host, 'g_resignbranch001');
    const move = await playFirstMove(game);

    // A fork of the mainline, with a token of its own.
    const alternative = move.alternatives[0];
    const forked = await game.object.fetch('/internal/branch', {
      requestId: 'req-branch-0001',
      gameId: game.gameId,
      branchId: 'main',
      sessionId: game.sessionId,
      idempotencyKey: 'idem-resign-branch-01',
      moveId: alternative?.id ?? 'a1a2',
    });
    expect(forked.status).toBe(200);
    const fork = await readJson<{ readonly branchId: string; readonly sessionToken: string }>(
      forked,
    );

    // The fork's token, presented for the mainline.
    const response = await resignViaRoute(host, {
      gameId: game.gameId,
      branchId: 'main',
      sessionToken: fork.sessionToken,
    });

    expect(response.status).toBe(401);
    const error = await readJson<ErrorResponse>(response);
    expect(error.error.code).toBe('unauthorized');
    expect(game.object.state()?.branches.main?.resignation).toBeNull();
  });

  it('refuses a game that is already over', async () => {
    const host = createGameHost();
    const game = await createGame(host, 'g_resigngameover01');
    await playFirstMove(game);

    const first = await resign(game);
    expect(first.status).toBe(200);

    const second = await resign(game);
    expect(second.status).toBe(409);
    const error = await readJson<ErrorResponse>(second);
    expect(error.error.code).toBe('game-over');
  });

  it('refuses a game the rules already ended', async () => {
    const host = createGameHost();
    const game = await createGame(host, 'g_resignmate000001');
    await playFirstMove(game);

    // A line that ends in checkmate: the game is over by the rules, and no
    // resignation may say otherwise.
    const state = game.object.state();
    const main = state?.branches.main;
    expect(state).toBeDefined();
    expect(main).toBeDefined();
    if (state === undefined || main === undefined) {
      return;
    }
    await game.object.seed({
      ...state,
      branches: {
        ...state.branches,
        main: { ...main, moves: SCHOLARS_MATE },
      },
    });

    const response = await resign(game);
    expect(response.status).toBe(409);
    const error = await readJson<ErrorResponse>(response);
    expect(error.error.code).toBe('game-over');
    expect(game.object.state()?.branches.main?.resignation).toBeNull();
  });
});
