/**
 * The Durable Object's request handling.
 *
 * This module is deliberately free of any Workers-only API. It takes an
 * explicit environment and an explicit {@link GameStore}, so the whole of
 * the game behaviour — idempotency, turn reservation, the budget, the
 * branching rule — can be exercised on Node with an in-memory store.
 *
 * The Durable Object class in `session.ts` is a thin shell around
 * {@link handleGameSessionRequest}.
 *
 * ## How a turn is reserved
 *
 * A turn is applied in two storage transactions with the provider call in
 * between:
 *
 *  1. **Reserve.** In one atomic read-modify-write the handler checks the
 *     idempotency key, checks that the branch is not already being advanced,
 *     replays the branch's line, applies the human move, generates the
 *     candidate set, reserves one unit of budget, and writes an `in-flight`
 *     idempotency record plus a *pending turn* on the branch.
 *  2. **Call.** The provider is called outside any transaction.
 *  3. **Commit.** In a second atomic read-modify-write the handler writes
 *     the model's move, the decision record and the completed idempotency
 *     record, whose stored response body is replayed verbatim to any later
 *     duplicate.
 *
 * The atomicity comes from two places. The store's `update` is exclusive:
 * no other update can interleave with the reservation, so exactly one
 * request can win the right to call the provider. And the *pending turn* on
 * the branch survives the provider call, so a second request that arrives
 * while the provider is in flight — the Durable Object's input gate is open
 * during an outbound fetch — finds the branch busy and is refused with a
 * conflict instead of starting a second call.
 */

import {
  CONTRACT_VERSION,
  type BranchResponse,
  type CreateGameResponse,
  type DecisionState,
  type GameStateResponse,
  type LegalMove,
  type MoveResponse,
  type PlayedMove,
  type ProviderId,
  type ResolvedCredential,
  type VisitorCredential,
} from '@jevs-gambit/contracts';
import { DEFAULT_POSITION, type ChessGame, type ReplayMove } from '@jevs-gambit/chess-core';
import type { z } from 'zod';

import {
  DEFAULT_SESSION_PAID_REQUEST_BUDGET,
  initialBudgetState,
  newSessionId,
} from '../security/index.js';
import { readNumber, type WorkerEnv } from '../env.js';
import type { ProviderRegistry } from '../providers/index.js';

import { reserveBudget } from './budget.js';
import { buildDecisionSummary } from './decision.js';
import { GameError, toGameError } from './errors.js';
import { buildGame, toReplayMove } from './engine.js';
import {
  branchFingerprint,
  decideIdempotency,
  idempotencyKeyFor,
  moveFingerprint,
} from './idempotency.js';
import { newBranchId, newDecisionId } from './ids.js';
import {
  branchPayloadSchema,
  createGamePayloadSchema,
  gameStatePayloadSchema,
  movePayloadSchema,
} from './internal.js';
import type { BranchState, DecisionRecord, GameState, IdempotencyRecord } from './state.js';
import type { GameStore } from './store.js';
import { runModelTurn, type ModelTurn } from './turn.js';
import { errorResponseFor, jsonResponse } from '../services/errors.js';
import { logEvent } from '../services/log.js';
import { providerTimeoutMs } from '../services/provider.js';
import type { SessionTokens } from '../services/session.js';

/** Everything the handler needs, supplied explicitly so it can be tested. */
export interface GameSessionContext {
  readonly env: WorkerEnv;
  readonly store: GameStore;
  readonly registry: ProviderRegistry;
  readonly tokens: SessionTokens;
  /** The name this Durable Object was created with, when it has one. */
  readonly expectedGameId: string | undefined;
}

/** The position and the candidate set, as offered to a model. */
interface ModelTurnPlan {
  /** The position after the human move, before the model's move. */
  readonly game: ChessGame;
  readonly candidates: readonly LegalMove[];
  /** The line before the model's move. */
  readonly movesBefore: readonly ReplayMove[];
  readonly fenBefore: string;
  readonly position: DecisionState;
  /** The human's move, when the turn began with one. */
  readonly humanMove: PlayedMove | undefined;
  /**
   * True when the human's move ended the game.
   *
   * The model is then never consulted: there is no legal move left for it to
   * choose and no position for it to reason about. The contract allows
   * `modelMove` and `decision` to be null for exactly this case.
   */
  readonly finished: boolean;
}

/** Dispatches an internal request to the right handler. */
export async function handleGameSessionRequest(
  context: GameSessionContext,
  request: Request,
): Promise<Response> {
  const url = new URL(request.url);
  switch (url.pathname) {
    case '/internal/create':
      return handleCreate(context, request);
    case '/internal/move':
      return handleMove(context, request);
    case '/internal/branch':
      return handleBranch(context, request);
    case '/internal/state':
      return handleState(context, request);
    default:
      return jsonResponse({ error: 'unknown internal route' }, 404);
  }
}

// ── Game creation ──────────────────────────────────────────────────────────

async function handleCreate(context: GameSessionContext, request: Request): Promise<Response> {
  const payload = await parseInternal(createGamePayloadSchema, request);
  return respondWith(payload.requestId, async () => {
    if (context.expectedGameId !== undefined && context.expectedGameId !== payload.gameId) {
      throw new GameError('bad-request', 'The game identifier does not match this session.');
    }

    const now = Date.now();
    const outcome = await context.store.update<{ state: GameState; created: boolean }>(
      (current) => {
        if (current !== undefined) {
          return { next: undefined, result: { state: current, created: false } };
        }
        const state: GameState = {
          gameId: payload.gameId,
          provider: payload.provider,
          humanColor: payload.humanColor,
          startFen: DEFAULT_POSITION,
          sessionId: newSessionId(),
          createdAt: now,
          branches: {
            main: {
              branchId: 'main',
              parentBranchId: null,
              parentDecisionId: null,
              moves: [],
              lastDecisionId: null,
              pendingTurn: null,
            },
          },
          decisions: {},
          idempotency: {},
          budget: initialBudgetState(now),
        };
        return { next: state, result: { state, created: true } };
      },
    );

    let state = outcome.state;

    if (outcome.created && payload.humanColor === 'black') {
      state = await playOpeningMove(context, payload, request.signal);
    }

    const response = await buildCreateResponse(context, state, 'main');
    logEvent({
      event: 'game_created',
      requestId: payload.requestId,
      gameId: state.gameId,
      branchId: 'main',
      provider: state.provider,
    });
    return jsonResponse(response);
  });
}

/**
 * Plays the model's opening move.
 *
 * The browser always submits the human's moves through `/api/move`, which is
 * the only trigger for a model turn. When the human plays Black, the model
 * must therefore open the game here, inside game creation.
 */
async function playOpeningMove(
  context: GameSessionContext,
  payload: { readonly requestId: string; readonly credential?: VisitorCredential | undefined },
  signal: AbortSignal,
): Promise<GameState> {
  const prepared = await context.store.update<
    | { readonly state: GameState; readonly plan: ModelTurnPlan | undefined }
    | { readonly error: GameError }
  >((current) => {
    if (current === undefined) {
      return { next: undefined, result: { error: new GameError('not-found', 'No such game.') } };
    }
    const branch = current.branches.main;
    if (branch === undefined) {
      return {
        next: undefined,
        result: { error: new GameError('internal-error', 'The game has no main branch.') },
      };
    }
    if (branch.moves.length > 0) {
      return { next: undefined, result: { state: current, plan: undefined } };
    }

    let budget = current.budget;
    if (isBillable(context, current.provider)) {
      try {
        budget = reserveBudget(current.budget, budgetLimit(context), Date.now());
      } catch (error: unknown) {
        return { next: undefined, result: { error: toGameError(error) } };
      }
    }

    const game = buildGame(current.startFen, branch.moves);
    const next: GameState = { ...current, budget };
    return {
      next,
      result: {
        state: next,
        plan: {
          game,
          candidates: game.legalMoves(),
          movesBefore: [...branch.moves],
          fenBefore: game.fen,
          position: game.decisionState(),
          humanMove: undefined,
          // The model always has the opening move when it plays White, so
          // the position it is asked about is never already finished.
          finished: false,
        },
      },
    };
  });

  if ('error' in prepared) {
    throw prepared.error;
  }
  if (prepared.plan === undefined) {
    return prepared.state;
  }

  const plan = prepared.plan;
  const provider = prepared.state.provider;

  const { turn, move } = await performModelTurn(context, {
    provider,
    plan,
    requestId: payload.requestId,
    signal,
    credential: toResolvedCredential(payload.credential),
  });

  const decision = buildDecisionRecord({
    id: newDecisionId(),
    branchId: 'main',
    plan,
    turn,
    provider,
  });

  const committed = await context.store.update<GameState | undefined>((current) => {
    if (current === undefined) {
      return { next: undefined, result: undefined };
    }
    const branch = current.branches.main;
    if (branch === undefined) {
      return { next: undefined, result: undefined };
    }
    const next: GameState = {
      ...current,
      branches: {
        ...current.branches,
        main: {
          ...branch,
          moves: [...plan.movesBefore, toReplayMove(move)],
          lastDecisionId: decision.id,
          pendingTurn: null,
        },
      },
      decisions: { ...current.decisions, [decision.id]: decision },
    };
    return { next, result: next };
  });

  if (committed === undefined) {
    throw new GameError('internal-error', 'The opening move could not be saved.');
  }
  return committed;
}

/** Builds the response for a created game. */
async function buildCreateResponse(
  context: GameSessionContext,
  state: GameState,
  branchId: string,
): Promise<CreateGameResponse> {
  const branch = state.branches[branchId];
  if (branch === undefined) {
    throw new GameError('not-found', 'No such branch.');
  }
  const game = buildGame(state.startFen, branch.moves);
  const sessionToken = await context.tokens.mint({
    gameId: state.gameId,
    branchId,
    sessionId: state.sessionId,
  });

  return {
    contractVersion: CONTRACT_VERSION,
    gameId: state.gameId,
    branchId,
    sessionToken,
    provider: state.provider,
    humanColor: state.humanColor,
    fen: game.fen,
    turn: game.turn,
    legalMoves: game.legalMoves(),
    status: game.status,
  };
}

// ── Moves ──────────────────────────────────────────────────────────────────

async function handleMove(context: GameSessionContext, request: Request): Promise<Response> {
  const payload = await parseInternal(movePayloadSchema, request);
  return respondWith(payload.requestId, async () => {
    const startedAt = Date.now();
    const fingerprint = moveFingerprint(payload.branchId, payload.move);
    const recordKey = idempotencyKeyFor(payload.branchId, payload.idempotencyKey);

    const reservation = await context.store.update<
      | {
          readonly kind: 'reserved';
          readonly plan: ModelTurnPlan;
          readonly provider: ProviderId;
          readonly sessionId: string;
        }
      | { readonly kind: 'replay'; readonly body: string | null; readonly sessionId: string }
      | { readonly kind: 'error'; readonly error: GameError }
    >((current) => {
      if (current === undefined) {
        return {
          next: undefined,
          result: { kind: 'error', error: new GameError('not-found', 'No such game.') },
        };
      }
      // The idempotency check comes **before** the authorisation check, and
      // that order matters.
      //
      // The server rotates the session identifier on every state change, so
      // the token a request carried when it first ran is no longer current.
      // A retry of that same request — same key, same move, same session — is
      // still the same request, and must be answered from the record rather
      // than refused. Otherwise a client whose response was lost in transit
      // would be locked out of a game it had already played, and the provider
      // guarantee ("a completed duplicate must not trigger inference again")
      // could not be honoured.
      //
      // The session identifier is part of the check, so a captured key is not
      // a bearer token: only the session that made the original request can
      // replay it. Any *other* request carrying a superseded token falls
      // through to the authorisation check below and is refused.
      const outcome = decideIdempotency(
        current.idempotency[recordKey],
        fingerprint,
        payload.sessionId,
      );
      if (outcome.kind === 'completed') {
        return {
          next: undefined,
          result: { kind: 'replay', body: outcome.response, sessionId: current.sessionId },
        };
      }

      const access = checkGameAccess(current, payload.gameId, payload.sessionId);
      if (access !== undefined) {
        return { next: undefined, result: { kind: 'error', error: access } };
      }
      if (payload.credential !== undefined && payload.credential.provider !== current.provider) {
        return {
          next: undefined,
          result: {
            kind: 'error',
            error: new GameError(
              'bad-request',
              'The credential is for a different provider than this game.',
            ),
          },
        };
      }

      if (outcome.kind === 'in-flight') {
        return {
          next: undefined,
          result: {
            kind: 'error',
            error: new GameError('conflict', 'That request is already being processed.'),
          },
        };
      }
      if (outcome.kind === 'conflict') {
        return {
          next: undefined,
          result: {
            kind: 'error',
            error: new GameError(
              'conflict',
              'That idempotency key was already used for a different move.',
            ),
          },
        };
      }

      const branch = current.branches[payload.branchId];
      if (branch === undefined) {
        return {
          next: undefined,
          result: { kind: 'error', error: new GameError('not-found', 'No such branch.') },
        };
      }
      if (branch.pendingTurn !== null) {
        return {
          next: undefined,
          result: {
            kind: 'error',
            error: new GameError(
              'conflict',
              'Another move is already being applied to this branch.',
            ),
          },
        };
      }

      const game = buildGame(current.startFen, branch.moves);
      if (game.status.over) {
        return {
          next: undefined,
          result: { kind: 'error', error: new GameError('game-over', 'The game is already over.') },
        };
      }

      const human = game.move({
        from: payload.move.from,
        to: payload.move.to,
        promotion: payload.move.promotion,
      });
      if (!human.ok) {
        return {
          next: undefined,
          result: {
            kind: 'error',
            error: new GameError('illegal-move', 'That move is not legal in this position.'),
          },
        };
      }

      // When the human's move ends the game there is nothing for the model to
      // decide, so no budget is spent and no provider is called.
      const finished = game.status.over;

      let budget = current.budget;
      if (!finished && isBillable(context, current.provider)) {
        try {
          budget = reserveBudget(current.budget, budgetLimit(context), Date.now());
        } catch (error: unknown) {
          return { next: undefined, result: { kind: 'error', error: toGameError(error) } };
        }
      }

      const now = Date.now();
      const pending: IdempotencyRecord = {
        status: 'in-flight',
        fingerprint,
        branchId: payload.branchId,
        sessionId: payload.sessionId,
        startedAt: now,
        response: null,
        statusCode: 200,
      };

      const next: GameState = {
        ...current,
        budget,
        branches: {
          ...current.branches,
          [payload.branchId]: {
            ...branch,
            pendingTurn: { idempotencyKey: recordKey, fingerprint, startedAt: now },
          },
        },
        idempotency: { ...current.idempotency, [recordKey]: pending },
      };

      return {
        next,
        result: {
          kind: 'reserved',
          provider: current.provider,
          sessionId: current.sessionId,
          plan: {
            game,
            candidates: game.legalMoves(),
            movesBefore: [...branch.moves, toReplayMove(human.move)],
            fenBefore: game.fen,
            position: game.decisionState(),
            humanMove: human.move,
            finished,
          },
        },
      };
    });

    if (reservation.kind === 'error') {
      throw reservation.error;
    }
    if (reservation.kind === 'replay') {
      if (reservation.body === null) {
        throw new GameError('internal-error', 'The stored response could not be replayed.');
      }
      return jsonBody(
        await reissueWithCurrentToken(
          reservation.body,
          context,
          payload.gameId,
          reservation.sessionId,
        ),
      );
    }

    const plan = reservation.plan;
    const humanMove = plan.humanMove;
    if (humanMove === undefined) {
      throw new GameError('internal-error', 'The human move could not be reconstructed.');
    }

    // The session identifier is rotated on every state change, so a token
    // that was superseded by this move stops working immediately.
    const nextSessionId = newSessionId();

    let turn: ModelTurn | undefined;
    let modelMove: PlayedMove | undefined;
    if (!plan.finished) {
      try {
        const performed = await performModelTurn(context, {
          provider: reservation.provider,
          plan,
          requestId: payload.requestId,
          signal: request.signal,
          credential: toResolvedCredential(payload.credential),
        });
        turn = performed.turn;
        modelMove = performed.move;
      } catch (error: unknown) {
        await releaseReservation(context, payload.branchId, recordKey, fingerprint);
        throw error;
      }
    }

    const decision =
      turn === undefined
        ? undefined
        : buildDecisionRecord({
            id: newDecisionId(),
            branchId: payload.branchId,
            plan,
            turn,
            provider: reservation.provider,
          });

    const sessionToken = await context.tokens.mint({
      gameId: payload.gameId,
      branchId: payload.branchId,
      sessionId: nextSessionId,
    });

    const history = [...plan.game.history()];
    const response: MoveResponse = {
      contractVersion: CONTRACT_VERSION,
      gameId: payload.gameId,
      branchId: payload.branchId,
      sessionToken,
      ply: history.length,
      fen: plan.game.fen,
      turn: plan.game.turn,
      history,
      legalMoves: plan.game.legalMoves(),
      humanMove,
      modelMove: modelMove ?? null,
      decision: decision === undefined ? null : buildDecisionSummary(decision),
      alternatives: (turn?.alternatives ?? []).map((alternative) => ({ ...alternative })),
      status: plan.game.status,
      timing: { decisionMs: turn?.latencyMs ?? 0, totalMs: Date.now() - startedAt },
    };

    const body = JSON.stringify(response);

    await context.store.update((current) => {
      if (current === undefined) {
        return { next: undefined, result: undefined };
      }
      const record = current.idempotency[recordKey];
      const recordIsOurs =
        record?.status === 'in-flight' && record.fingerprint === fingerprint;
      if (
        !recordIsOurs ||
        // Compare-and-swap: if another request advanced the session while
        // this one was waiting on the provider, this commit must not land.
        current.sessionId !== reservation.sessionId
      ) {
        return { next: undefined, result: undefined };
      }
      const branch = current.branches[payload.branchId];
      if (branch === undefined) {
        return { next: undefined, result: undefined };
      }
      const next: GameState = {
        ...current,
        sessionId: nextSessionId,
        branches: {
          ...current.branches,
          [payload.branchId]: {
            ...branch,
            moves:
              modelMove === undefined
                ? [...plan.movesBefore]
                : [...plan.movesBefore, toReplayMove(modelMove)],
            lastDecisionId: decision?.id ?? branch.lastDecisionId,
            pendingTurn: null,
          },
        },
        decisions:
          decision === undefined
            ? current.decisions
            : { ...current.decisions, [decision.id]: decision },
        idempotency: {
          ...current.idempotency,
          [recordKey]: { ...record, status: 'completed', response: body },
        },
      };
      return { next, result: undefined };
    });

    if (decision !== undefined) {
      logEvent({
        event: 'decision',
        requestId: payload.requestId,
        gameId: payload.gameId,
        branchId: payload.branchId,
        provider: decision.provider,
        model: decision.model,
        latencyMs: decision.latencyMs,
        selectedId: decision.selectedId,
        ...(decision.inputTokens === undefined ? {} : { inputTokens: decision.inputTokens }),
      });
    }

    return jsonBody(body);
  });
}

// ── Branching ──────────────────────────────────────────────────────────────

async function handleBranch(context: GameSessionContext, request: Request): Promise<Response> {
  const payload = await parseInternal(branchPayloadSchema, request);
  return respondWith(payload.requestId, async () => {
    const startedAt = Date.now();
    const fingerprint = branchFingerprint(payload.branchId, payload.moveId);
    const recordKey = idempotencyKeyFor(payload.branchId, payload.idempotencyKey);

    // The new branch's identifier and token are minted before the
    // transaction, so that the whole branch — identifier, token and stored
    // response — is decided in one atomic step.
    //
    // The session identifier is rotated here too: branching is a state change,
    // and the token the client used to ask for the branch stops working once
    // the branch exists.
    const branchId = newBranchId();
    const nextSessionId = newSessionId();
    const sessionToken = await context.tokens.mint({
      gameId: payload.gameId,
      branchId,
      sessionId: nextSessionId,
    });

    const outcome = await context.store.update<
      | { readonly kind: 'created'; readonly state: GameState; readonly decision: DecisionRecord }
      | { readonly kind: 'replay'; readonly body: string | null; readonly sessionId: string }
      | { readonly kind: 'error'; readonly error: GameError }
    >((current) => {
      if (current === undefined) {
        return {
          next: undefined,
          result: { kind: 'error', error: new GameError('not-found', 'No such game.') },
        };
      }

      // As in the move handler: the idempotency check comes first, so that a
      // retry of a completed branch request is answered from the record
      // rather than refused for carrying a superseded token.
      const idempotency = decideIdempotency(
        current.idempotency[recordKey],
        fingerprint,
        payload.sessionId,
      );
      if (idempotency.kind === 'completed') {
        return {
          next: undefined,
          result: { kind: 'replay', body: idempotency.response, sessionId: current.sessionId },
        };
      }

      const access = checkGameAccess(current, payload.gameId, payload.sessionId);
      if (access !== undefined) {
        return { next: undefined, result: { kind: 'error', error: access } };
      }

      if (idempotency.kind === 'in-flight' || idempotency.kind === 'conflict') {
        return {
          next: undefined,
          result: {
            kind: 'error',
            error: new GameError(
              'conflict',
              'That idempotency key was already used for a different branch.',
            ),
          },
        };
      }

      const branch = current.branches[payload.branchId];
      if (branch === undefined) {
        return {
          next: undefined,
          result: { kind: 'error', error: new GameError('not-found', 'No such branch.') },
        };
      }
      if (branch.pendingTurn !== null) {
        return {
          next: undefined,
          result: {
            kind: 'error',
            error: new GameError(
              'conflict',
              'Another move is already being applied to this branch.',
            ),
          },
        };
      }

      if (branch.lastDecisionId === null) {
        return {
          next: undefined,
          result: {
            kind: 'error',
            error: new GameError(
              'invalid-provider-selection',
              'There is no decision on this branch to branch from.',
              { status: 422 },
            ),
          },
        };
      }
      const decision = current.decisions[branch.lastDecisionId];
      if (decision === undefined) {
        return {
          next: undefined,
          result: {
            kind: 'error',
            error: new GameError(
              'invalid-provider-selection',
              'There is no decision on this branch to branch from.',
              { status: 422 },
            ),
          },
        };
      }

      // The alternative must be one the model actually considered.
      const considered = decision.alternatives.some(
        (alternative) => alternative.id === payload.moveId,
      );
      if (!considered) {
        return {
          next: undefined,
          result: {
            kind: 'error',
            error: new GameError(
              'invalid-provider-selection',
              'That move was not one of the alternatives the model considered.',
              { status: 422 },
            ),
          },
        };
      }

      // The new line is the line before the model's last move, plus the
      // chosen alternative. Replaying it rebuilds the repetition state for
      // this line alone.
      const game = buildGame(current.startFen, decision.movesBefore);
      const played = game.moveById(payload.moveId);
      if (!played.ok) {
        return {
          next: undefined,
          result: {
            kind: 'error',
            error: new GameError(
              'invalid-provider-selection',
              'That move was not one of the alternatives the model considered.',
              { status: 422 },
            ),
          },
        };
      }

      const moves: readonly ReplayMove[] = [...decision.movesBefore, toReplayMove(played.move)];
      const forked: BranchState = {
        branchId,
        parentBranchId: payload.branchId,
        parentDecisionId: decision.id,
        moves,
        lastDecisionId: null,
        pendingTurn: null,
      };

      const next: GameState = {
        ...current,
        branches: { ...current.branches, [branchId]: forked },
        idempotency: {
          ...current.idempotency,
          [recordKey]: {
            status: 'in-flight',
            fingerprint,
            branchId: payload.branchId,
            sessionId: payload.sessionId,
            startedAt: Date.now(),
            response: null,
            statusCode: 200,
          },
        },
      };

      return { next, result: { kind: 'created', state: next, decision } };
    });

    if (outcome.kind === 'error') {
      throw outcome.error;
    }
    if (outcome.kind === 'replay') {
      if (outcome.body === null) {
        throw new GameError('internal-error', 'The stored response could not be replayed.');
      }
      return jsonBody(
        await reissueWithCurrentToken(outcome.body, context, payload.gameId, outcome.sessionId),
      );
    }

    const forkedMoves = outcome.state.branches[branchId]?.moves ?? [];
    const game = buildGame(outcome.state.startFen, forkedMoves);
    const history = [...game.history()];
    const lastMove = history[history.length - 1];
    if (lastMove === undefined) {
      throw new GameError('internal-error', 'The branch could not be read back.');
    }

    const response: BranchResponse = {
      contractVersion: CONTRACT_VERSION,
      gameId: payload.gameId,
      branchId,
      sessionToken,
      ply: history.length,
      fen: game.fen,
      turn: game.turn,
      history,
      legalMoves: game.legalMoves(),
      humanMove: lastMove,
      modelMove: null,
      decision: buildDecisionSummary(outcome.decision),
      alternatives: outcome.decision.alternatives.map((alternative) => ({ ...alternative })),
      status: game.status,
      timing: { decisionMs: 0, totalMs: Date.now() - startedAt },
    };

    const body = JSON.stringify(response);

    await context.store.update((current) => {
      if (current === undefined) {
        return { next: undefined, result: undefined };
      }
      const record = current.idempotency[recordKey];
      const recordIsOurs =
        record?.status === 'in-flight' && record.fingerprint === fingerprint;
      if (!recordIsOurs) {
        return { next: undefined, result: undefined };
      }
      const next: GameState = {
        ...current,
        sessionId: nextSessionId,
        idempotency: {
          ...current.idempotency,
          [recordKey]: { ...record, status: 'completed', response: body },
        },
      };
      return { next, result: undefined };
    });

    logEvent({
      event: 'branch_created',
      requestId: payload.requestId,
      gameId: payload.gameId,
      branchId,
      provider: outcome.decision.provider,
      model: outcome.decision.model,
      selectedId: payload.moveId,
    });

    return jsonBody(body);
  });
}

// ── State ──────────────────────────────────────────────────────────────────

async function handleState(context: GameSessionContext, request: Request): Promise<Response> {
  const payload = await parseInternal(gameStatePayloadSchema, request);
  return respondWith(payload.requestId, async () => {
    const state = await context.store.read();
    if (state === undefined) {
      throw new GameError('not-found', 'No such game.');
    }
    const access = checkGameAccess(state, payload.gameId, payload.sessionId);
    if (access !== undefined) {
      throw access;
    }
    const branch = state.branches[payload.branchId];
    if (branch === undefined) {
      throw new GameError('not-found', 'No such branch.');
    }

    const game = buildGame(state.startFen, branch.moves);
    const history = [...game.history()];
    const sessionToken = await context.tokens.mint({
      gameId: state.gameId,
      branchId: branch.branchId,
      sessionId: state.sessionId,
    });

    const response: GameStateResponse = {
      contractVersion: CONTRACT_VERSION,
      gameId: state.gameId,
      branchId: branch.branchId,
      sessionToken,
      ply: history.length,
      fen: game.fen,
      turn: game.turn,
      history,
      legalMoves: game.legalMoves(),
      status: game.status,
    };
    return jsonResponse(response);
  });
}

// ── Helpers ────────────────────────────────────────────────────────────────

/**
 * Checks that the caller may act on this game.
 *
 * The session identifier is part of the signed token, so it cannot be
 * guessed; comparing it with the stored one stops a token minted for a
 * different session from acting here.
 */
/**
 * Re-issue a stored response with a current session token.
 *
 * A stored response carries the session token that was current when the
 * request first ran. The server rotates that token on every state change, so
 * replaying the stored body verbatim would hand the caller a token that no
 * longer works. The body is therefore re-issued with a freshly minted token
 * bound to the session's current identifier and to the branch the stored
 * response belongs to.
 *
 * Nothing else in the body changes: the replayed move, the history and the
 * decision are exactly what happened the first time.
 */
async function reissueWithCurrentToken(
  body: string,
  context: GameSessionContext,
  gameId: string,
  sessionId: string,
): Promise<string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body) as unknown;
  } catch {
    return body;
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return body;
  }
  const record = parsed as Record<string, unknown>;
  const branchId = record.branchId;
  if (typeof branchId !== 'string') {
    return body;
  }
  const sessionToken = await context.tokens.mint({ gameId, branchId, sessionId });
  return JSON.stringify({ ...record, sessionToken });
}

function checkGameAccess(
  state: GameState,
  gameId: string,
  sessionId: string,
): GameError | undefined {
  if (state.gameId !== gameId) {
    return new GameError('not-found', 'No such game.');
  }
  if (state.sessionId !== sessionId) {
    return new GameError('unauthorized', 'This session may not act on this game.');
  }
  return undefined;
}

/** Whether calls to this provider consume budget. */
function isBillable(context: GameSessionContext, provider: ProviderId): boolean {
  const adapter = context.registry.get(provider);
  return adapter?.capabilities.billable ?? false;
}

/** The per-session budget limit. */
function budgetLimit(context: GameSessionContext): number {
  return readNumber(context.env.SESSION_PAID_REQUEST_BUDGET, DEFAULT_SESSION_PAID_REQUEST_BUDGET, {
    min: 0,
    max: 100_000,
  });
}

/** Turns a visitor credential into the shape the adapters expect. */
function toResolvedCredential(
  credential: VisitorCredential | undefined,
): ResolvedCredential | undefined {
  if (credential === undefined) {
    return undefined;
  }
  return credential.accountId === undefined
    ? { apiKey: credential.apiKey }
    : { apiKey: credential.apiKey, accountId: credential.accountId };
}

/** Calls the provider and applies the move it chose. */
async function performModelTurn(
  context: GameSessionContext,
  options: {
    readonly provider: ProviderId;
    readonly plan: ModelTurnPlan;
    readonly requestId: string;
    readonly signal: AbortSignal;
    readonly credential: ResolvedCredential | undefined;
  },
): Promise<{ readonly turn: ModelTurn; readonly move: PlayedMove }> {
  const turn = await runModelTurn({
    registry: context.registry,
    provider: options.provider,
    model: context.registry.modelFor(options.provider),
    requestId: options.requestId,
    signal: options.signal,
    timeoutMs: providerTimeoutMs(context.env),
    credential: options.credential,
    position: options.plan.position,
    candidates: options.plan.candidates,
  });

  const outcome = options.plan.game.moveById(turn.selected.id);
  if (!outcome.ok) {
    throw new GameError(
      'internal-error',
      'The chosen move could not be applied.',
      'the selected candidate was not legal in the authoritative position',
    );
  }
  return { turn, move: outcome.move };
}

/** Builds the record of one model decision. */
function buildDecisionRecord(options: {
  readonly id: string;
  readonly branchId: string;
  readonly plan: ModelTurnPlan;
  readonly turn: ModelTurn;
  readonly provider: ProviderId;
}): DecisionRecord {
  return {
    id: options.id,
    branchId: options.branchId,
    movesBefore: options.plan.movesBefore,
    fen: options.plan.fenBefore,
    candidates: [...options.plan.candidates],
    selectedId: options.turn.selected.id,
    alternatives: options.turn.alternatives.map((alternative) => ({ ...alternative })),
    probabilityById: { ...options.turn.probabilityById },
    provider: options.provider,
    model: options.turn.model,
    confidence: options.turn.confidence,
    hasProbabilities: options.turn.hasProbabilities,
    latencyMs: options.turn.latencyMs,
    inputTokens: options.turn.inputTokens,
    ply: options.plan.movesBefore.length,
  };
}

/**
 * Gives up a reserved turn.
 *
 * Called when the provider call fails. The turn is released so that the
 * client may retry; nothing about the branch has changed, because a turn is
 * only committed once the whole exchange has succeeded.
 */
async function releaseReservation(
  context: GameSessionContext,
  branchId: string,
  recordKey: string,
  fingerprint: string,
): Promise<void> {
  await context.store.update((current) => {
    if (current === undefined) {
      return { next: undefined, result: undefined };
    }
    const record = current.idempotency[recordKey];
    const branch = current.branches[branchId];
    const recordIsOurs = record?.status === 'in-flight' && record.fingerprint === fingerprint;
    const turnIsOurs = branch?.pendingTurn?.fingerprint === fingerprint;
    if (!recordIsOurs && !turnIsOurs) {
      return { next: undefined, result: undefined };
    }

    const idempotency = { ...current.idempotency };
    if (recordIsOurs) {
      delete idempotency[recordKey];
    }
    const branches = { ...current.branches };
    if (branch !== undefined && turnIsOurs) {
      branches[branchId] = { ...branch, pendingTurn: null };
    }
    return { next: { ...current, idempotency, branches }, result: undefined };
  });
}

/** Parses an internal payload, failing as a bad request if it is wrong. */
async function parseInternal<T extends z.ZodType>(
  schema: T,
  request: Request,
): Promise<z.infer<T>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new GameError('bad-request', 'The internal request was malformed.');
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new GameError('bad-request', 'The internal request was malformed.');
  }
  return parsed.data;
}

/** Builds a JSON response from an already serialised body. */
function jsonBody(body: string): Response {
  return new Response(body, {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

/** Runs a handler and maps any failure onto a structured error response. */
async function respondWith(requestId: string, run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (error: unknown) {
    return errorResponseFor(error, requestId);
  }
}
