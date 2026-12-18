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
 * the branch survives the provider call, so a *different* request that
 * arrives while the provider is in flight — the Durable Object's input gate
 * is open during an outbound fetch — finds the branch busy and is refused
 * with a conflict instead of starting a second call.
 *
 * An *identical* request that arrives at the same moment is not refused. It
 * waits for the first one and is answered with the same body, so the client
 * sees one move rather than two answers.
 */

import {
  CONTRACT_VERSION,
  type BranchResponse,
  type CreateGameResponse,
  type DecisionState,
  type GameStateResponse,
  type JevStyle,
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
import {
  releaseInferenceSlot,
  reserveInference,
  type GuardDenial,
  type GuardReleaseOutcome,
  type GuardReservation,
} from './guard-client.js';
import { buildDecisionSummary } from './decision.js';
import { GameError, toGameError, turnAmbiguousError } from './errors.js';
import { branchStatus, buildGame, oppositeColor, toReplayMove } from './engine.js';
import type { InFlightResults } from './inflight.js';
import {
  branchCapError,
  branchCount,
  exceedsPlyCap,
  plyCapError,
  pruneDecisions,
  pruneIdempotency,
  wouldExceedBranchCap,
  readGameCleanupPolicy,
  nextAlarmAt,
} from './limits.js';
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
  resignPayloadSchema,
} from './internal.js';
import type { BranchState, DecisionRecord, GameState, IdempotencyRecord } from './state.js';
import type { GameStore } from './store.js';
import { runModelTurn, type ModelTurn, LEASE_MS } from './turn.js';
import { maybeFault } from './faults.js';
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
  readonly inflight: InFlightResults;
  readonly scheduleAlarm?: ((when: number | null) => Promise<void>) | undefined;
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
  /**
   * The branch's own line as it stood when the turn was reserved.
   *
   * This is the turn's compare-and-swap anchor: the turn may only commit
   * while the branch still carries this line. A turn that was planned against
   * an older line must never overwrite a newer committed one.
   */
  readonly baseMoves: readonly ReplayMove[];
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
    case '/internal/resign':
      return handleResign(context, request);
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

    // The session identifier is minted here rather than inside the store
    // update, so that the guard can be consulted *before* the game exists.
    //
    // When the human plays Black, the model opens the game, and that is a
    // billable provider call. Reserving first means a refusal never leaves
    // an orphaned game behind — a game with no moves that the browser would
    // poll for ever.
    const sessionId = newSessionId();
    const opensWithModel = payload.humanColor === 'black';
    let reservation: GuardReservation | undefined;
    if (opensWithModel) {
      reservation = await guardReservation(context, {
        provider: payload.provider,
        sessionId,
        requestId: payload.requestId,
        credential: toResolvedCredential(payload.credential),
      });
    }

    let failed = false;
    try {
      const outcome = await context.store.update<{ state: GameState; created: boolean }>(
        (current) => {
          if (current !== undefined) {
            return { next: undefined, result: { state: current, created: false } };
          }
          const state: GameState = {
            gameId: payload.gameId,
            provider: payload.provider,
            humanColor: payload.humanColor,
            style: payload.style,
            startFen: DEFAULT_POSITION,
            sessionId,
            createdAt: now,
            updatedAt: now,
            branches: {
              main: {
                branchId: 'main',
                parentBranchId: null,
                parentDecisionId: null,
                moves: [],
                lastDecisionId: null,
                pendingTurn: null,
                resignation: null,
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

      if (outcome.created && opensWithModel) {
        try {
          state = await playOpeningMove(context, payload, request.signal, reservation);
        } catch (error: unknown) {
          failed = true;
          // The game was written but the opening move failed. Remove it, so a
          // game the client never learns the identifier of is not left behind
          // in storage.
          if (outcome.created) {
            await context.store.delete();
          }
          throw error;
        }
      }

      const response = await buildCreateResponse(context, state, 'main');
      // The game's idle horizon is armed as soon as it exists: a game
      // nobody plays is exactly the game the cleanup policy is for.
      await scheduleTurnAlarm(context, state);
      logEvent({
        event: 'game_created',
        requestId: payload.requestId,
        gameId: state.gameId,
        branchId: 'main',
        provider: state.provider,
      });
      return jsonResponse(response);
    } catch (error: unknown) {
      failed = true;
      throw error;
    } finally {
      // The reservation taken above belongs to the caller: release it once
      // the opening move is done, whether it succeeded or not.
      const reservationId = reservation?.reservationId;
      if (reservation !== undefined && reservationId !== undefined) {
        await releaseGuardSlot(context.env, {
          reservationId,
          outcome: failed ? 'ambiguous' : 'post-dispatch',
        });
      }
    }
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
  reservation: GuardReservation | undefined,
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

    // A visitor's credential is only ever used for the provider it was
    // issued for. Sending it anywhere else would leak it to a service that
    // never saw it.
    if (payload.credential !== undefined && payload.credential.provider !== current.provider) {
      return {
        next: undefined,
        result: {
          error: new GameError(
            'bad-request',
            'The credential is for a different provider than this game.',
          ),
        },
      };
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
          baseMoves: [...branch.moves],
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
    sessionId: prepared.state.sessionId,
    style: prepared.state.style,
    reservation,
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

    // Retention runs on every write, so the state the game carries stays
    // bounded whatever the client does. The opening move writes onto main,
    // and main is its own protected line.
    const commitAt = Date.now();
    const next: GameState = {
      ...current,
      updatedAt: commitAt,
      branches: {
        ...current.branches,
        main: {
          ...branch,
          moves: [...plan.movesBefore, toReplayMove(move)],
          lastDecisionId: decision.id,
          pendingTurn: null,
        },
      },
      decisions: pruneDecisions(
        { ...current.decisions, [decision.id]: decision },
        { protectedBranchIds: new Set(['main']) },
      ),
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
    style: state.style,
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

    const join = context.inflight.join({
      gameId: payload.gameId,
      branchId: payload.branchId,
      recordKey,
    });
    const owned = join.kind === 'created' ? join.publication : null;
    const joined = join.kind === 'joined' ? join.publication : null;

    const recoveryEnabled = isRecoveryDispatchEnabled(context.env);

    try {
      await maybeFault('before-reservation');

      const reservation = await context.store.update<
        | {
            readonly kind: 'reserved';
            readonly plan: ModelTurnPlan;
            readonly provider: ProviderId;
            readonly sessionId: string;
            readonly style: JevStyle;
            readonly recovery: boolean;
          }
        | { readonly kind: 'replay'; readonly body: string | null; readonly sessionId: string }
        | { readonly kind: 'wait'; readonly recordKey: string }
        | { readonly kind: 'ambiguous' }
        | { readonly kind: 'error'; readonly error: GameError }
      >(async (current) => {
        if (current === undefined) {
          return {
            next: undefined,
            result: { kind: 'error', error: new GameError('not-found', 'No such game.') },
          };
        }
        const record = current.idempotency[recordKey];
        const outcome = decideIdempotency(record, fingerprint, payload.sessionId);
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

        // Ambiguous turn handling.
        if (record?.turnState === 'ambiguous') {
          const attempts = record.attempts ?? 1;
          const canRecover = recoveryEnabled && attempts <= 1;
          if (!canRecover) {
            return { next: undefined, result: { kind: 'ambiguous' } };
          }
          const now = Date.now();
          const branch = current.branches[payload.branchId];
          if (branch === undefined) {
            return {
              next: undefined,
              result: { kind: 'error', error: new GameError('not-found', 'No such branch.') },
            };
          }
          // P2R-002: if another turn is already pending on this branch, do
          // not recover this one — proceeding would let the commit below wipe
          // the other turn's pending slot. Refuse with 'ambiguous'; the
          // client retries later.
          if (branch.pendingTurn !== null && branch.pendingTurn.fingerprint !== fingerprint) {
            return { next: undefined, result: { kind: 'ambiguous' } };
          }
          // The move the ambiguous turn was made for. The turn never
          // committed, so the branch's line does not carry it: the recovery
          // has to put it back before the model is asked anything.
          const humanMove = record.humanMove;
          if (humanMove === undefined) {
            // The record predates the recovery policy: without the move
            // there is nothing to recover, and the client is told so.
            return { next: undefined, result: { kind: 'ambiguous' } };
          }
          const recoveryRecord: IdempotencyRecord = {
            ...record,
            status: 'in-flight',
            turnState: 'reserved',
            dispatchAttempted: false,
            attempts: attempts + 1,
            leaseUntilAt: now + LEASE_MS,
            startedAt: now,
            turnId: record.turnId ?? crypto.randomUUID(),
            reservation: record.reservation,
          };
          const nextBranch =
            branch.pendingTurn === null
              ? {
                  ...branch,
                  pendingTurn: { idempotencyKey: recordKey, fingerprint, startedAt: now },
                }
              : branch;
          const game = buildGame(current.startFen, nextBranch.moves);
          const replayed = game.move({
            from: humanMove.from,
            to: humanMove.to,
            promotion: humanMove.promotion,
          });
          if (!replayed.ok) {
            // The move is not legal on this line any more: the branch has
            // moved on, so the stale turn is not recovered.
            return { next: undefined, result: { kind: 'ambiguous' } };
          }
          const movesBefore = [...nextBranch.moves, toReplayMove(replayed.move)];
          const plan: ModelTurnPlan = {
            game,
            candidates: game.legalMoves(),
            movesBefore,
            baseMoves: [...nextBranch.moves],
            fenBefore: game.fen,
            position: game.decisionState(),
            humanMove: replayed.move,
            finished: game.status.over,
          };
          await maybeFault('during-recovery-and-client-retry');
          const next: GameState = {
            ...current,
            branches: { ...current.branches, [payload.branchId]: nextBranch },
            idempotency: { ...current.idempotency, [recordKey]: recoveryRecord },
          };
          return {
            next,
            result: {
              kind: 'reserved',
              provider: current.provider,
              sessionId: current.sessionId,
              style: current.style,
              plan,
              recovery: true,
            },
          };
        }

        if (outcome.kind === 'in-flight') {
          return {
            next: undefined,
            result: { kind: 'wait', recordKey },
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
        if (game.status.over || branch.resignation !== null) {
          // A resigned branch is over even though the rules do not say so:
          // the position still has legal moves, but the game is finished.
          return {
            next: undefined,
            result: {
              kind: 'error',
              error: new GameError('game-over', 'The game is already over.'),
            },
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

        const finished = game.status.over;

        if (exceedsPlyCap(branch.moves.length, finished)) {
          throw plyCapError(branch.moves.length, finished);
        }

        let budget = current.budget;
        if (!finished && isBillable(context, current.provider)) {
          try {
            budget = reserveBudget(current.budget, budgetLimit(context), Date.now());
          } catch (error: unknown) {
            return { next: undefined, result: { kind: 'error', error: toGameError(error) } };
          }
        }

        const now = Date.now();
        const turnId = crypto.randomUUID();
        const pending: IdempotencyRecord = {
          status: 'in-flight',
          fingerprint,
          branchId: payload.branchId,
          sessionId: payload.sessionId,
          startedAt: now,
          response: null,
          statusCode: 200,
          turnState: 'reserved',
          turnId,
          leaseUntilAt: now + LEASE_MS,
          dispatchAttempted: false,
          attempts: 1,
          reservation: { reservationId: null, outcome: null },
          // The move this turn is for. A turn that ends ambiguously is
          // recovered by replaying it, and the branch's own line does not
          // carry it until the turn commits.
          humanMove: {
            from: payload.move.from,
            to: payload.move.to,
            ...(payload.move.promotion === undefined ? {} : { promotion: payload.move.promotion }),
          },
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
            style: current.style,
            plan: {
              game,
              candidates: game.legalMoves(),
              movesBefore: [...branch.moves, toReplayMove(human.move)],
              baseMoves: [...branch.moves],
              fenBefore: game.fen,
              position: game.decisionState(),
              humanMove: human.move,
              finished,
            },
            recovery: false,
          },
        };
      });

      // The alarm is armed as soon as the turn is reserved: the sweep is
      // what recovers a turn whose request never came back, so the alarm may
      // not wait for a step that a fault can skip.
      const stateAfterReserve = await context.store.read();
      if (stateAfterReserve !== undefined) {
        await scheduleTurnAlarm(context, stateAfterReserve);
      }

      await maybeFault('after-reservation');

      if (reservation.kind === 'error') {
        throw reservation.error;
      }
      if (reservation.kind === 'ambiguous') {
        throw turnAmbiguousError();
      }
      if (reservation.kind === 'wait') {
        const body = joined === null ? null : await context.inflight.awaitResult(joined);
        if (body === null) {
          throw new GameError(
            'conflict',
            'That request is already being processed. Please try again.',
          );
        }
        return jsonBody(body);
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
      if (reservation.recovery && plan.humanMove === undefined) {
        // A recovered turn replays the move it was made for, so its plan
        // always carries that move. A plan without one cannot be answered.
        throw new GameError('internal-error', 'The recovered turn has no move to answer.');
      }
      const humanMove = plan.humanMove;

      const sessionId = reservation.sessionId;

      let turn: ModelTurn | undefined;
      let modelMove: PlayedMove | undefined;

      let dispatched = false;
      let guardReservationId: string | undefined;
      if (!plan.finished) {
        try {
          await maybeFault('before-dispatch');
          const g = await guardReservation(context, {
            provider: reservation.provider,
            sessionId,
            requestId: payload.requestId,
            credential: toResolvedCredential(payload.credential),
          });
          guardReservationId = g.reservationId;

          await context.store.update((current) => {
            if (current === undefined) {
              return { next: undefined, result: undefined };
            }
            const rec = current.idempotency[recordKey];
            if (rec?.status !== 'in-flight') {
              return { next: undefined, result: undefined };
            }
            const nextRec: IdempotencyRecord = {
              ...rec,
              dispatchAttempted: true,
              turnState: 'dispatched',
              leaseUntilAt: rec.leaseUntilAt ?? Date.now() + LEASE_MS,
              reservation: {
                reservationId: guardReservationId ?? null,
                outcome: null,
              },
            };
            const next: GameState = {
              ...current,
              idempotency: { ...current.idempotency, [recordKey]: nextRec },
            };
            return { next, result: undefined };
          });
          dispatched = true;

          const performed = await performModelTurn(context, {
            provider: reservation.provider,
            plan,
            requestId: payload.requestId,
            signal: request.signal,
            credential: toResolvedCredential(payload.credential),
            sessionId,
            style: reservation.style,
            reservation: g,
          });
          turn = performed.turn;
          modelMove = performed.move;
        } catch (error: unknown) {
          if (dispatched) {
            // The provider may have been reached: the turn is ambiguous and
            // is never retried on the server's initiative.
            await markTurnAmbiguous(context, {
              recordKey,
              branchId: payload.branchId,
              fingerprint,
            });
            if (guardReservationId !== undefined) {
              await releaseGuardSlot(context.env, {
                reservationId: guardReservationId,
                outcome: 'ambiguous',
              });
            }
          } else {
            await context.store.update((current) => {
              if (current === undefined) {
                return { next: undefined, result: undefined };
              }
              const rec = current.idempotency[recordKey];
              if (rec?.status === 'in-flight') {
                const next: GameState = {
                  ...current,
                  idempotency: {
                    ...current.idempotency,
                    [recordKey]: { ...rec, turnState: 'failed-pre-dispatch' },
                  },
                };
                return { next, result: undefined };
              }
              return { next: undefined, result: undefined };
            });
            if (guardReservationId !== undefined) {
              await releaseGuardSlot(context.env, {
                reservationId: guardReservationId,
                outcome: 'pre-dispatch-failure',
              });
            }
            await releaseReservation(context, payload.branchId, recordKey, fingerprint);
          }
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
        sessionId,
      });

      const history = [...plan.game.history()];
      let resolvedHumanMove: PlayedMove;
      if (humanMove !== undefined) {
        resolvedHumanMove = humanMove;
      } else if (history.length > 0) {
        const last = history[history.length - 1];
        if (last === undefined) {
          throw new GameError('internal-error', 'The human move could not be reconstructed.');
        }
        resolvedHumanMove = last;
      } else {
        throw new GameError('internal-error', 'The human move could not be reconstructed.');
      }
      const response: MoveResponse = {
        contractVersion: CONTRACT_VERSION,
        gameId: payload.gameId,
        branchId: payload.branchId,
        sessionToken,
        style: reservation.style,
        ply: history.length,
        fen: plan.game.fen,
        turn: plan.game.turn,
        history,
        legalMoves: plan.game.legalMoves(),
        humanMove: resolvedHumanMove,
        modelMove: modelMove ?? null,
        decision: decision === undefined ? null : buildDecisionSummary(decision),
        alternatives: (turn?.alternatives ?? []).map((alternative) => ({ ...alternative })),
        status: plan.game.status,
        timing: { decisionMs: turn?.latencyMs ?? 0, totalMs: Date.now() - startedAt },
      };

      const body = JSON.stringify(response);

      let committed = false;
      try {
        await maybeFault('after-response-before-commit');

        committed = await context.store.update<boolean>((current) => {
          if (current === undefined) {
            return { next: undefined, result: false };
          }
          const rec = current.idempotency[recordKey];
          const recordIsOurs = rec?.status === 'in-flight' && rec.fingerprint === fingerprint;
          if (!recordIsOurs) {
            return { next: undefined, result: false };
          }
          const branch = current.branches[payload.branchId];
          if (branch === undefined) {
            return { next: undefined, result: false };
          }
          // The turn may only commit against the line it was planned on. A
          // newer committed turn must never be overwritten by a stale one,
          // so the branch's line is the second half of the comparison.
          if (!sameLine(branch.moves, plan.baseMoves)) {
            return { next: undefined, result: false };
          }
          const next: GameState = {
            ...current,
            updatedAt: Date.now(),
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
                ? pruneDecisions(current.decisions, {
                    protectedBranchIds: new Set([payload.branchId, 'main']),
                  })
                : pruneDecisions(
                    { ...current.decisions, [decision.id]: decision },
                    { protectedBranchIds: new Set([payload.branchId, 'main']) },
                  ),
            idempotency: pruneIdempotency(
              {
                ...current.idempotency,
                [recordKey]: {
                  ...rec,
                  status: 'completed',
                  response: body,
                  turnState: 'committed',
                },
              },
              { now: Date.now() },
            ),
          };
          return { next, result: true };
        });
      } catch (error: unknown) {
        // Fault or storage failure after the response was built: the move was
        // never committed, and the provider may have answered, so the turn is
        // ambiguous.
        await markTurnAmbiguous(context, {
          recordKey,
          branchId: payload.branchId,
          fingerprint,
        });
        if (guardReservationId !== undefined) {
          await releaseGuardSlot(context.env, {
            reservationId: guardReservationId,
            outcome: 'ambiguous',
          });
        }
        throw error;
      }

      if (!committed) {
        // The turn lost its compare-and-swap: another turn committed on this
        // branch first. The newer turn is kept, and this one is ambiguous.
        await markTurnAmbiguous(context, {
          recordKey,
          branchId: payload.branchId,
          fingerprint,
        });
        if (guardReservationId !== undefined) {
          await releaseGuardSlot(context.env, {
            reservationId: guardReservationId,
            outcome: 'ambiguous',
          });
        }
        throw new GameError(
          'conflict',
          'The game changed while the model was deciding. Please try that move again.',
        );
      }

      if (guardReservationId !== undefined) {
        await releaseGuardSlot(context.env, {
          reservationId: guardReservationId,
          outcome: 'post-dispatch',
        });
      }

      const stateAfterCommit = await context.store.read();
      if (stateAfterCommit !== undefined) {
        await scheduleTurnAlarm(context, stateAfterCommit);
      }

      await maybeFault('after-commit-before-response');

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

      owned?.publish(body);
      return jsonBody(body);
    } finally {
      owned?.release();
    }
  });
}

// ── Branching ──────────────────────────────────────────────────────────────

async function handleBranch(context: GameSessionContext, request: Request): Promise<Response> {
  const payload = await parseInternal(branchPayloadSchema, request);
  return respondWith(payload.requestId, async () => {
    const startedAt = Date.now();
    const fingerprint = branchFingerprint(payload.branchId, payload.moveId);
    const recordKey = idempotencyKeyFor(payload.branchId, payload.idempotencyKey);

    // The in-flight registry is joined **before** the transaction, exactly as
    // the move path does it.
    //
    // Two identical branch requests can arrive at the same moment — a
    // double-clicked "play this instead" button, or a retry of a request
    // whose answer was lost in transit — and the second one must *wait* for
    // the first one's result and be answered with it. Refusing it with a
    // conflict would be wrong twice over: the client asked for a branch that
    // exists, and the branch must not be created twice.
    //
    // The registry is namespaced by game identity, so two games are never
    // joined together; and the key carries the branch as well as the record
    // key, so two branches of the same game never see each other's result
    // either.
    const join = context.inflight.join({
      gameId: payload.gameId,
      branchId: payload.branchId,
      recordKey,
    });
    const owned = join.kind === 'created' ? join.publication : null;
    const joined = join.kind === 'joined' ? join.publication : null;

    try {
      // The new branch's identifier is minted before the transaction, so that
      // the branch and the record that describes it are decided together.
      //
      // The *token* is minted after the transaction, once the branch is known
      // to exist. It names the **same session** as the one that asked for the
      // branch: the session identifier is fixed for the life of a game, and
      // the token is scoped to a branch — so the branch's token opens the
      // branch, and the token the client already holds still opens the
      // mainline. Both timelines stay reachable.
      const branchId = newBranchId();

      const outcome = await context.store.update<
        | { readonly kind: 'created'; readonly state: GameState; readonly decision: DecisionRecord }
        | { readonly kind: 'replay'; readonly body: string | null; readonly sessionId: string }
        | { readonly kind: 'wait' }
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

        if (wouldExceedBranchCap(current)) {
          return {
            next: undefined,
            result: { kind: 'error', error: branchCapError(branchCount(current)) },
          };
        }

        if (idempotency.kind === 'in-flight') {
          // The same request is already running. The caller waits for its
          // result instead of starting a second branch.
          return { next: undefined, result: { kind: 'wait' } };
        }

        if (idempotency.kind === 'conflict') {
          // The key was used for a different move. Replaying the first
          // request's answer would be a lie, so the request is refused.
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

        if (branch.resignation !== null) {
          // The branch has been resigned: the game on it is over, and there is
          // nothing left to fork.
          return {
            next: undefined,
            result: {
              kind: 'error',
              error: new GameError('game-over', 'The game is already over.'),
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
          resignation: null,
        };

        const next: GameState = {
          ...current,
          updatedAt: Date.now(),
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
      if (outcome.kind === 'wait') {
        // An identical request is already running. Its result is the answer to
        // this one too, so the caller waits for it rather than being refused.
        const body = joined === null ? null : await context.inflight.awaitResult(joined);
        if (body === null) {
          throw new GameError(
            'conflict',
            'That request is already being processed. Please try again.',
          );
        }
        return jsonBody(body);
      }

      // This request owns the branch: it is the one that created it, and the
      // one that publishes the result the duplicates are waiting for.
      await maybeFault('after-branch-reservation');

      const sessionToken = await context.tokens.mint({
        gameId: payload.gameId,
        branchId,
        sessionId: payload.sessionId,
      });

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
        style: outcome.state.style,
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

      const committed = await context.store.update<boolean>((current) => {
        if (current === undefined) {
          return { next: undefined, result: false };
        }
        const record = current.idempotency[recordKey];
        const recordIsOurs = record?.status === 'in-flight' && record.fingerprint === fingerprint;
        if (!recordIsOurs) {
          return { next: undefined, result: false };
        }
        const next: GameState = {
          ...current,
          updatedAt: Date.now(),
          idempotency: pruneIdempotency(
            {
              ...current.idempotency,
              [recordKey]: { ...record, status: 'completed', response: body },
            },
            { now: Date.now() },
          ),
        };
        return { next, result: true };
      });

      if (!committed) {
        throw new GameError(
          'conflict',
          'The game changed while the branch was being created. Please try again.',
        );
      }

      logEvent({
        event: 'branch_created',
        requestId: payload.requestId,
        gameId: payload.gameId,
        branchId,
        provider: outcome.decision.provider,
        model: outcome.decision.model,
        selectedId: payload.moveId,
      });

      // The duplicates that joined this request are waiting for exactly this
      // body: it names the branch that was created and the token that opens it.
      owned?.publish(body);

      return jsonBody(body);
    } finally {
      owned?.release();
    }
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
      style: state.style,
      ply: history.length,
      fen: game.fen,
      turn: game.turn,
      history,
      legalMoves: game.legalMoves(),
      status: branchStatus(state, branch),
    };
    return jsonResponse(response);
  });
}

// ── Resignation ────────────────────────────────────────────────────────────

/**
 * Ends the game because the human gave up.
 *
 * A resignation is a state change and nothing else. It calls no provider, it
 * reserves no inference-guard slot and it spends none of the deployment's
 * paid budget: there is no model to consult and no inference to pay for.
 *
 * What it does is record, in the authoritative state, that the branch is over
 * and who won — so that the status every client reads, the move history and
 * the PGN export all agree about how the game ended.
 */
async function handleResign(context: GameSessionContext, request: Request): Promise<Response> {
  const payload = await parseInternal(resignPayloadSchema, request);
  return respondWith(payload.requestId, async () => {
    const outcome = await context.store.update<
      | { readonly kind: 'resigned'; readonly state: GameState; readonly branch: BranchState }
      | { readonly kind: 'error'; readonly error: GameError }
    >((current) => {
      if (current === undefined) {
        return {
          next: undefined,
          result: { kind: 'error', error: new GameError('not-found', 'No such game.') },
        };
      }

      const access = checkGameAccess(current, payload.gameId, payload.sessionId);
      if (access !== undefined) {
        return { next: undefined, result: { kind: 'error', error: access } };
      }

      const branch = current.branches[payload.branchId];
      if (branch === undefined) {
        return {
          next: undefined,
          result: { kind: 'error', error: new GameError('not-found', 'No such branch.') },
        };
      }
      if (branch.pendingTurn !== null) {
        // A turn is being applied to this branch right now. Resigning now
        // would race the turn's commit, so the request is refused and the
        // player may resign again once the turn has landed.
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
      if (game.status.over || branch.resignation !== null) {
        // The rules ended the game, or the game was already resigned. Either
        // way there is nothing left to resign.
        return {
          next: undefined,
          result: {
            kind: 'error',
            error: new GameError('game-over', 'The game is already over.'),
          },
        };
      }

      // The human resigns and the model wins. The colour is the game's own:
      // the human plays one colour for the whole game, on every branch.
      const winner = oppositeColor(current.humanColor);
      const now = Date.now();
      const resigned: BranchState = {
        ...branch,
        resignation: { resignedBy: current.humanColor, winner, recordedAt: now },
      };
      const next: GameState = {
        ...current,
        updatedAt: now,
        branches: { ...current.branches, [payload.branchId]: resigned },
      };
      return { next, result: { kind: 'resigned', state: next, branch: resigned } };
    });

    if (outcome.kind === 'error') {
      throw outcome.error;
    }

    const state = outcome.state;
    const branch = outcome.branch;
    const game = buildGame(state.startFen, branch.moves);
    const history = [...game.history()];

    // The resignation is activity, so the game's own idle horizon moves with
    // it: the game must not be swept before its time is up.
    await scheduleTurnAlarm(context, state);

    // A resignation is a state change, so the token rotates exactly as it
    // does after a move.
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
      style: state.style,
      ply: history.length,
      fen: game.fen,
      turn: game.turn,
      history,
      legalMoves: game.legalMoves(),
      status: branchStatus(state, branch),
    };

    logEvent({
      event: 'game_resigned',
      requestId: payload.requestId,
      gameId: state.gameId,
      branchId: branch.branchId,
    });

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
  return {
    provider: credential.provider,
    apiKey: credential.apiKey,
    ...(credential.accountId === undefined ? {} : { accountId: credential.accountId }),
  };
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
    /** The game session this turn belongs to. */
    readonly sessionId: string;
    /** The game's play style, passed through to the provider. */
    readonly style: JevStyle;
    /**
     * A reservation the caller already took. When present, this function
     * neither reserves nor releases: the caller owns it.
     */
    readonly reservation?: GuardReservation | undefined;
  },
): Promise<{ readonly turn: ModelTurn; readonly move: PlayedMove }> {
  // Every billable provider call in the application goes through here, so
  // this is the single place the deployment-wide guard is consulted. The
  // reservation is released in a `finally`, so a provider timeout, an abort
  // or a thrown error still gives the concurrency slot back.
  const ownsReservation = options.reservation === undefined;
  let reservationId: string | undefined = options.reservation?.reservationId ?? undefined;
  if (ownsReservation) {
    const reservation = await guardReservation(context, {
      provider: options.provider,
      sessionId: options.sessionId,
      requestId: options.requestId,
      credential: options.credential,
    });
    reservationId = reservation.reservationId;
  }

  let failed = false;
  try {
    await maybeFault('during-dispatch');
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
      style: options.style,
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
  } catch (error: unknown) {
    failed = true;
    throw error;
  } finally {
    if (ownsReservation && reservationId !== undefined) {
      await releaseGuardSlot(context.env, {
        reservationId,
        outcome: failed ? 'ambiguous' : 'post-dispatch',
      });
    }
  }
}

/**
 * Asks the deployment-wide guard whether one provider call may proceed.
 *
 * `billable` says whether the call costs the deployment money; a visitor
 * credential is the difference between the visitor paying their own way and
 * the deployment paying for them.
 *
 * @throws GameError when the guard refuses the call.
 */
async function guardReservation(
  context: GameSessionContext,
  options: {
    readonly provider: ProviderId;
    readonly sessionId: string;
    readonly requestId: string;
    readonly credential: ResolvedCredential | undefined;
  },
): Promise<GuardReservation> {
  const reservation = await reserveInference(context.env, {
    sessionId: options.sessionId,
    billable: isBillable(context, options.provider),
    visitorCredential: options.credential !== undefined,
    requestId: options.requestId,
  });
  if (!reservation.allowed) {
    throw guardError(reservation.reason);
  }
  return reservation;
}

/** Maps a guard refusal onto the domain error vocabulary. */
function guardError(reason: GuardDenial | undefined): GameError {
  switch (reason) {
    case 'sponsored-disabled':
      return new GameError(
        'provider-not-configured',
        'This deployment does not pay for model inference on a visitor’s behalf.',
        `the inference guard refused the call: ${reason}`,
      );
    case 'deployment-budget':
    case 'too-many-in-flight':
      return new GameError(
        'rate-limited',
        'The deployment is busy right now. Please try again shortly.',
        `the inference guard refused the call: ${reason}`,
      );
    default:
      // The guard could not be reached, so the call failed closed. That is an
      // upstream failure, not a rate limit.
      return new GameError(
        'provider-unavailable',
        'The model provider is unavailable.',
        'the inference guard could not be reached',
      );
  }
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
    recordedAt: Date.now(),
    compacted: false,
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

/**
 * Marks a turn as ambiguous and frees its branch.
 *
 * The turn is over as far as the server knows: the provider may or may not
 * have answered, and the server will not retry it — a request that may have
 * been billed is never silently retried. The idempotency record stays, so a
 * duplicate of the same request is answered with the ambiguity rather than
 * with a second provider call.
 *
 * The branch is freed as well. A branch that stayed locked would strand the
 * game: the client could neither retry the turn nor play on.
 */
async function markTurnAmbiguous(
  context: GameSessionContext,
  options: {
    readonly recordKey: string;
    readonly branchId: string;
    readonly fingerprint: string;
  },
): Promise<void> {
  await context.store.update((current) => {
    if (current === undefined) {
      return { next: undefined, result: undefined };
    }
    const rec = current.idempotency[options.recordKey];
    if (rec?.status !== 'in-flight') {
      return { next: undefined, result: undefined };
    }
    const branches = { ...current.branches };
    const branch = branches[options.branchId];
    if (branch !== undefined && branch.pendingTurn?.fingerprint === options.fingerprint) {
      branches[options.branchId] = { ...branch, pendingTurn: null };
    }
    const next: GameState = {
      ...current,
      branches,
      idempotency: {
        ...current.idempotency,
        [options.recordKey]: { ...rec, turnState: 'ambiguous', dispatchAttempted: true },
      },
    };
    return { next, result: undefined };
  });
}

/**
 * Releases an inference-guard slot.
 *
 * The release is idempotent by reservation id, so a transient failure can be
 * retried safely — and the retry is what keeps a failed release from leaking
 * the deployment's capacity (and its budget, when the turn never reached the
 * provider).
 *
 * A release that still fails does not fail the request it belongs to: the
 * guard reclaims an unreleased reservation when its lease expires, and the
 * failure is logged rather than hidden.
 */
export async function releaseGuardSlot(
  env: WorkerEnv,
  options: { readonly reservationId: string; readonly outcome: GuardReleaseOutcome },
): Promise<void> {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await maybeFault('during-guard-release');
      await releaseInferenceSlot(env, options);
      return;
    } catch (error: unknown) {
      if (attempt === 2) {
        logEvent({
          event: 'error',
          outcome: 'guard_release_failed',
          detail: error instanceof Error ? error.name : 'unknown',
        });
      }
    }
  }
}

/** Whether two lines of play are the same line. */
function sameLine(left: readonly ReplayMove[], right: readonly ReplayMove[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  return left.every((move, index) => {
    const other = right[index];
    return other?.from === move.from && other.to === move.to && other.promotion === move.promotion;
  });
}

/** Whether recovery dispatch is enabled. */
function isRecoveryDispatchEnabled(env: WorkerEnv): boolean {
  const raw = (env as WorkerEnv & { RECOVERY_DISPATCH_ENABLED?: string }).RECOVERY_DISPATCH_ENABLED;
  return (
    String(raw ?? '')
      .trim()
      .toLowerCase() === 'true' || String(raw ?? '').trim() === '1'
  );
}

/**
 * Arms the Durable Object's alarm.
 *
 * Two things can need the alarm: the game's own idle horizon (the expired
 * game sweep) and the lease of an in-flight turn (the turn sweep). The alarm
 * is armed for the earlier of the two, and the game's horizon is armed even
 * when no turn is in flight — otherwise a game nobody plays would never be
 * swept, which is exactly the game the cleanup policy exists for.
 */
async function scheduleTurnAlarm(context: GameSessionContext, state: GameState): Promise<void> {
  const leases = Object.values(state.idempotency)
    .filter(
      (r): r is IdempotencyRecord & { readonly leaseUntilAt: number } =>
        r.status === 'in-flight' && r.leaseUntilAt !== undefined,
    )
    .map((r) => r.leaseUntilAt);
  const policy = readGameCleanupPolicy(context.env);
  const gameHorizon = policy.enabled ? nextAlarmAt(state, policy.ttlMs) : null;
  const leaseHorizon = leases.length > 0 ? Math.min(...leases) : null;
  const when =
    gameHorizon === null
      ? leaseHorizon
      : leaseHorizon === null
        ? gameHorizon
        : Math.min(gameHorizon, leaseHorizon);
  if (when === null) {
    return;
  }
  await context.scheduleAlarm?.(when);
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
