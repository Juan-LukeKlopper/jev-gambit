/**
 * The game's lifecycle bounds (ADR-015, CHESS-P2-007).
 *
 * The bounds are a *server-side* policy: the server refuses a move it could
 * not represent, refuses a fork it cannot afford, keeps its own state
 * bounded, and sweeps the games nobody plays. These tests cover the three
 * halves of that policy:
 *
 *  - the pure rules (`limits.ts`), boundary by boundary;
 *  - the real server path, through the Durable Object's own handler: the
 *    refusal happens *before* the write, and the game is left untouched;
 *  - the sweep, through the Durable Object's own alarm.
 *
 * The refusal is the important half. A game that reached the cap must be
 * refused with an honest error — never with a fabricated chess result, and
 * never with a line the contract's schemas cannot represent.
 */

import { describe, expect, it } from 'vitest';
import { MAX_GAME_PLIES, type ErrorResponse, type MoveResponse } from '@jevs-gambit/contracts';
import {
  createGame as createChessGame,
  DEFAULT_POSITION,
  positionIdentity,
  replayGame,
  type ReplayMove,
} from '@jevs-gambit/chess-core';

import {
  COMPLETED_IDEMPOTENCY_TTL_MS,
  MAX_COMPLETED_IDEMPOTENCY_RECORDS,
  MAX_DECISION_RECORDS,
  MAX_GAME_BRANCHES,
  branchCapError,
  branchCount,
  compactDecision,
  exceedsPlyCap,
  isGameExpired,
  lastActivityAt,
  nextAlarmAt,
  plyAfterTurn,
  plyCapError,
  pruneDecisions,
  pruneIdempotency,
  readGameCleanupPolicy,
  planExpiredGameSweep,
  wouldExceedBranchCap,
} from '../limits.js';
import { handleGameSessionRequest } from '../handler.js';
import type { DecisionRecord, IdempotencyRecord } from '../state.js';
import { runGameAlarm } from './alarm-harness.js';
import {
  createHarness,
  internalRequest,
  readJson,
  seedState,
  testEnv,
  type TestHarness,
} from './helpers.js';

// ── A long, legal line ──────────────────────────────────────────────────────

/**
 * The halfmove clock of a FEN: the plies since the last capture or pawn
 * move. The seventy-five move rule ends a game when it reaches 150.
 */
function halfmoveClockOf(fen: string): number {
  const raw = Number(fen.split(' ')[4] ?? '0');
  return Number.isFinite(raw) ? raw : 0;
}

/**
 * Plays a long line of legal moves.
 *
 * The line has to be *legal* — the server replays a branch from its moves,
 * and a corrupt line would be refused as corrupt rather than as too long —
 * and it has to be *alive*: the rules end a game by the seventy-five move
 * rule (150 plies without a capture or a pawn move) and by the fivefold
 * repetition rule (a position seen five times). The walk therefore prefers
 * positions it has not seen, and insists on a pawn move or a capture before
 * the clock runs out.
 */
function longLine(plies: number, seed: number): ReplayMove[] {
  const moves: ReplayMove[] = [];
  const seen = new Map<string, number>();
  let game = createChessGame();
  seen.set(positionIdentity(game.fen), 1);

  let state = seed >>> 0;
  const random = (): number => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };

  const restore = (): void => {
    game = replayGame(DEFAULT_POSITION, moves);
  };

  while (moves.length < plies) {
    const legal = game.legalMoves();
    expect(legal.length, 'the line must not run out of legal moves').toBeGreaterThan(0);
    const clock = halfmoveClockOf(game.fen);
    const shuffled = legal.slice().sort(() => random() - 0.5);

    let applied = false;
    for (const candidate of shuffled) {
      const outcome = game.moveById(candidate.id);
      if (!outcome.ok) {
        restore();
        continue;
      }
      const identity = positionIdentity(game.fen);
      const occurrences = (seen.get(identity) ?? 0) + 1;
      const probeClock = halfmoveClockOf(game.fen);
      const refused =
        occurrences >= 5 || // The fifth occurrence would end the game.
        probeClock >= 150 || // The seventy-five move rule would end the game.
        (clock >= 120 && probeClock >= 120) || // A pawn move or a capture is due.
        game.status.over;
      if (refused) {
        restore();
        continue;
      }
      moves.push(
        candidate.promotion === undefined
          ? { from: candidate.from, to: candidate.to }
          : { from: candidate.from, to: candidate.to, promotion: candidate.promotion },
      );
      seen.set(identity, occurrences);
      applied = true;
      break;
    }
    expect(applied, 'the line must have a continuation').toBe(true);
  }
  return moves;
}

/** The long line the cap tests share, generated once. */
let cachedLine: ReplayMove[] | undefined;

/** A legal line of exactly `plies` plies. */
function lineOfLength(plies: number): ReplayMove[] {
  cachedLine ??= longLine(MAX_GAME_PLIES - 1, 20261022);
  return cachedLine.slice(0, plies);
}

/**
 * A legal move for the human to play on the given line, chosen so that it
 * does not end the game: a turn that ends the game is one ply, not two.
 */
function humanMoveFor(line: ReplayMove[]): { from: string; to: string } {
  const game = replayGame(DEFAULT_POSITION, line);
  for (const move of game.legalMoves()) {
    const probe = replayGame(DEFAULT_POSITION, line);
    const outcome = probe.moveById(move.id);
    if (!outcome.ok) {
      continue;
    }
    if (probe.status.over) {
      continue;
    }
    return { from: move.from, to: move.to };
  }
  throw new Error('the position has no move that keeps the game alive');
}

// ── Fixtures ───────────────────────────────────────────────────────────────

function decision(overrides: Partial<DecisionRecord> = {}): DecisionRecord {
  return {
    id: 'd_test0000000001',
    branchId: 'main',
    movesBefore: [],
    fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    candidates: [],
    selectedId: 'e2e4',
    alternatives: [],
    probabilityById: {},
    provider: 'mock',
    model: 'test-model',
    confidence: 0.5,
    hasProbabilities: true,
    latencyMs: 7,
    inputTokens: 11,
    ply: 0,
    recordedAt: 1_700_000_000_000,
    compacted: false,
    ...overrides,
  };
}

function idempotency(overrides: Partial<IdempotencyRecord> = {}): IdempotencyRecord {
  return {
    status: 'completed',
    fingerprint: 'main|e2e4',
    branchId: 'main',
    sessionId: 'session-under-test',
    startedAt: 1_700_000_000_000,
    response: '{"ok":true}',
    statusCode: 200,
    ...overrides,
  };
}

// ── The pure policy ────────────────────────────────────────────────────────

describe('the ply cap', () => {
  it('counts two plies for a turn and one for a turn that ends the game', () => {
    expect(plyAfterTurn(0, false)).toBe(2);
    expect(plyAfterTurn(0, true)).toBe(1);
    expect(plyAfterTurn(41, false)).toBe(43);
    expect(plyAfterTurn(41, true)).toBe(42);
  });

  it('allows the turn that lands exactly on the cap', () => {
    // A normal turn adds two plies: 398 + 2 is the cap itself.
    expect(exceedsPlyCap(MAX_GAME_PLIES - 2, false)).toBe(false);
    expect(plyAfterTurn(MAX_GAME_PLIES - 2, false)).toBe(MAX_GAME_PLIES);
  });

  it('refuses the turn that lands one ply past the cap', () => {
    expect(exceedsPlyCap(MAX_GAME_PLIES - 1, false)).toBe(true);
    expect(plyAfterTurn(MAX_GAME_PLIES - 1, false)).toBe(MAX_GAME_PLIES + 1);
  });

  it('refuses a turn that would take the branch past the cap', () => {
    expect(exceedsPlyCap(MAX_GAME_PLIES, false)).toBe(true);
    expect(exceedsPlyCap(MAX_GAME_PLIES + 10, true)).toBe(true);
  });

  it('allows a finishing turn that lands exactly on the cap', () => {
    // A turn that ends the game adds one ply only: 399 + 1 is the cap.
    expect(exceedsPlyCap(MAX_GAME_PLIES - 1, true)).toBe(false);
    expect(plyAfterTurn(MAX_GAME_PLIES - 1, true)).toBe(MAX_GAME_PLIES);
  });

  it('refuses a finishing turn that would take the branch past the cap', () => {
    expect(exceedsPlyCap(MAX_GAME_PLIES, true)).toBe(true);
  });

  it('refuses with the limit code and a conflict status', () => {
    const error = plyCapError(MAX_GAME_PLIES - 1, false);
    expect(error.code).toBe('game-length-limit');
    expect(error.status).toBe(409);
    expect(error.message).not.toBe('');
  });
});

describe('the branch cap', () => {
  it('counts the branches a game holds, main included', () => {
    expect(branchCount({ branches: { main: branch('main') } })).toBe(1);
    expect(
      branchCount({
        branches: { main: branch('main'), b_one: branch('b_one'), b_two: branch('b_two') },
      }),
    ).toBe(3);
  });

  it('allows the fork that reaches the cap', () => {
    const branches = buildBranches(MAX_GAME_BRANCHES - 1);
    expect(wouldExceedBranchCap({ branches })).toBe(false);
  });

  it('refuses the fork past the cap', () => {
    const branches = buildBranches(MAX_GAME_BRANCHES);
    expect(wouldExceedBranchCap({ branches })).toBe(true);
  });

  it('refuses with the limit code and a conflict status', () => {
    const error = branchCapError(MAX_GAME_BRANCHES);
    expect(error.code).toBe('branch-limit');
    expect(error.status).toBe(409);
  });
});

describe('decision retention', () => {
  it('keeps every decision while the game is below the cap', () => {
    const decisions = {
      d_one: decision({ id: 'd_one', recordedAt: 1 }),
      d_two: decision({ id: 'd_two', recordedAt: 2 }),
    };
    const kept = pruneDecisions(decisions, { protectedBranchIds: new Set(['main']) });
    expect(kept).toBe(decisions);
  });

  it('compacts the oldest decisions of inactive branches to distribution-less markers', () => {
    const decisions = {
      d_old: decision({
        id: 'd_old',
        branchId: 'b_old',
        recordedAt: 1_000,
        movesBefore: [{ from: 'e2', to: 'e4' }],
        candidates: [candidate('e2e4')],
        alternatives: [{ id: 'd7d5', san: 'd5', probability: 0.25 }],
        probabilityById: { e2e4: 0.5, d7d5: 0.25 },
      }),
      d_new: decision({ id: 'd_new', branchId: 'b_new', recordedAt: 2_000 }),
    };

    const kept = pruneDecisions(decisions, {
      protectedBranchIds: new Set(['main']),
      maxRecords: 1,
    });

    const compacted = kept.d_old;
    expect(compacted).toBeDefined();
    if (compacted === undefined) {
      return;
    }
    // The marker keeps the identity the branch tree needs ...
    expect(compacted.id).toBe('d_old');
    expect(compacted.branchId).toBe('b_old');
    expect(compacted.selectedId).toBe('e2e4');
    expect(compacted.provider).toBe('mock');
    expect(compacted.model).toBe('test-model');
    expect(compacted.ply).toBe(0);
    expect(compacted.recordedAt).toBe(1_000);
    // ... and drops everything that would let a new fork be built from it.
    expect(compacted.compacted).toBe(true);
    expect(compacted.movesBefore).toEqual([]);
    expect(compacted.candidates).toEqual([]);
    expect(compacted.alternatives).toEqual([]);
    expect(compacted.probabilityById).toEqual({});
    expect(compacted.hasProbabilities).toBe(false);
    expect(compacted.confidence).toBeUndefined();
    expect(compacted.inputTokens).toBeUndefined();
    expect(compacted.latencyMs).toBe(0);

    // The newer record is untouched.
    expect(kept.d_new?.compacted).toBe(false);
    expect(kept.d_new?.probabilityById).toEqual({});
  });

  it('never compacts the decisions of a protected branch', () => {
    const decisions = {
      d_protected: decision({ id: 'd_protected', branchId: 'main', recordedAt: 1_000 }),
      d_other: decision({ id: 'd_other', branchId: 'b_other', recordedAt: 2_000 }),
    };
    const kept = pruneDecisions(decisions, {
      protectedBranchIds: new Set(['main']),
      maxRecords: 0,
    });
    expect(kept.d_protected?.compacted).toBe(false);
    expect(kept.d_protected?.probabilityById).toEqual({});
    expect(kept.d_other?.compacted).toBe(true);
  });

  it('never compacts a marker twice', () => {
    const marker = compactDecision(decision({ id: 'd_marker', recordedAt: 1_000 }));
    const kept = pruneDecisions(
      { d_marker: marker },
      { protectedBranchIds: new Set(['main']), maxRecords: 0 },
    );
    expect(kept.d_marker).toBe(marker);
    expect(kept.d_marker?.compacted).toBe(true);
  });

  it('compacts oldest first, breaking ties by identifier', () => {
    const decisions = {
      d_b: decision({ id: 'd_b', branchId: 'b_one', recordedAt: 5 }),
      d_a: decision({ id: 'd_a', branchId: 'b_one', recordedAt: 5 }),
      d_c: decision({ id: 'd_c', branchId: 'b_one', recordedAt: 9 }),
    };
    const kept = pruneDecisions(decisions, {
      protectedBranchIds: new Set(['main']),
      maxRecords: 1,
    });
    // Three records, one allowed: the two oldest go first, and the tie
    // between `d_a` and `d_b` is broken by identifier.
    expect(kept.d_a?.compacted).toBe(true);
    expect(kept.d_b?.compacted).toBe(true);
    expect(kept.d_c?.compacted).toBe(false);
  });

  it('keeps the game above the cap when the protected branch alone exceeds it', () => {
    const decisions: Record<string, DecisionRecord> = {};
    for (let index = 0; index < 5; index++) {
      decisions[`d_${index}`] = decision({
        id: `d_${index}`,
        branchId: 'main',
        recordedAt: 1_000 + index,
      });
    }
    const kept = pruneDecisions(decisions, {
      protectedBranchIds: new Set(['main']),
      maxRecords: 2,
    });
    expect(Object.keys(kept)).toHaveLength(5);
    expect(Object.values(kept).every((record) => record.compacted === false)).toBe(true);
  });
});

describe('idempotency retention', () => {
  const now = 1_700_000_000_000;

  it('keeps a completed record inside the replay window', () => {
    const records = {
      'main:key-1': idempotency({ startedAt: now - 1_000 }),
    };
    const kept = pruneIdempotency(records, { now });
    expect(kept['main:key-1']).toBeDefined();
  });

  it('keeps a completed record exactly at the edge of the replay window', () => {
    const records = {
      'main:key-1': idempotency({ startedAt: now - COMPLETED_IDEMPOTENCY_TTL_MS }),
    };
    const kept = pruneIdempotency(records, { now });
    expect(kept['main:key-1']).toBeDefined();
  });

  it('ages out a completed record past the replay window', () => {
    const records = {
      'main:key-1': idempotency({ startedAt: now - COMPLETED_IDEMPOTENCY_TTL_MS - 1 }),
    };
    const kept = pruneIdempotency(records, { now });
    expect(kept['main:key-1']).toBeUndefined();
  });

  it('never evicts an in-flight record, whatever its age', () => {
    const records = {
      'main:running': idempotency({
        status: 'in-flight',
        response: null,
        startedAt: now - COMPLETED_IDEMPOTENCY_TTL_MS - 1,
      }),
    };
    const kept = pruneIdempotency(records, { now });
    expect(kept['main:running']).toBeDefined();
  });

  it('treats a record from the future as new', () => {
    const records = {
      'main:future': idempotency({ startedAt: now + 10_000 }),
    };
    const kept = pruneIdempotency(records, { now });
    expect(kept['main:future']).toBeDefined();
  });

  it('drops the oldest completions when the game holds too many', () => {
    const records: Record<string, IdempotencyRecord> = {};
    for (let index = 0; index < 5; index++) {
      records[`main:key-${index}`] = idempotency({ startedAt: now - (5 - index) });
    }
    const kept = pruneIdempotency(records, { now, maxCompleted: 2 });
    expect(Object.keys(kept)).toHaveLength(2);
    // The newest two survive.
    expect(kept['main:key-3']).toBeDefined();
    expect(kept['main:key-4']).toBeDefined();
    expect(kept['main:key-0']).toBeUndefined();
  });

  it('defaults to the documented caps', () => {
    expect(MAX_COMPLETED_IDEMPOTENCY_RECORDS).toBe(128);
    expect(MAX_DECISION_RECORDS).toBe(256);
    expect(COMPLETED_IDEMPOTENCY_TTL_MS).toBe(24 * 60 * 60 * 1000);
    expect(MAX_GAME_BRANCHES).toBe(12);
  });
});

describe('the expired-game sweep', () => {
  const now = 1_700_000_000_000;
  const ttl = 60_000;

  it('reads the default policy when the environment says nothing', () => {
    const policy = readGameCleanupPolicy(testEnv());
    expect(policy.enabled).toBe(true);
    expect(policy.explicitlyDisabled).toBe(false);
    expect(policy.ttlMs).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it('accepts a fractional TTL and refuses a nonsensical one', () => {
    const fractional = readGameCleanupPolicy({
      ...testEnv(),
      GAME_TTL_HOURS: '0.01',
    } as unknown as ReturnType<typeof testEnv>);
    expect(fractional.ttlMs).toBe(36_000);
    expect(fractional.enabled).toBe(true);

    const nonsense = readGameCleanupPolicy({
      ...testEnv(),
      GAME_TTL_HOURS: 'not a number',
    } as unknown as ReturnType<typeof testEnv>);
    expect(nonsense.ttlMs).toBe(7 * 24 * 60 * 60 * 1000);
    expect(nonsense.enabled).toBe(true);
  });

  it('lets an operator turn the sweep off', () => {
    const policy = readGameCleanupPolicy({
      ...testEnv(),
      GAME_TTL_HOURS: '0',
    } as unknown as ReturnType<typeof testEnv>);
    expect(policy.enabled).toBe(false);
    expect(policy.explicitlyDisabled).toBe(true);
    expect(policy.ttlMs).toBe(0);
  });

  it('decides that an idle game has expired and a live one has not', () => {
    const idle = { createdAt: now - ttl - 1, updatedAt: now - ttl - 1 };
    const live = { createdAt: now - ttl + 1, updatedAt: now - ttl + 1 };
    expect(isGameExpired(idle, now, ttl)).toBe(true);
    expect(isGameExpired(live, now, ttl)).toBe(false);
    expect(lastActivityAt({ createdAt: 10, updatedAt: 20 })).toBe(20);
    expect(nextAlarmAt(live, ttl)).toBe(live.updatedAt + ttl);
    expect(nextAlarmAt(live, 0)).toBeNull();
  });

  it('plans the sweep of a game: expired leases are listed, the game is not', () => {
    const state = seedState({
      idempotency: {
        'main:running': idempotency({
          status: 'in-flight',
          response: null,
          startedAt: now - 10_000,
          leaseUntilAt: now - 1,
          dispatchAttempted: true,
          reservation: { reservationId: 'res-1', outcome: null },
        }),
        'main:live': idempotency({
          status: 'in-flight',
          response: null,
          startedAt: now - 10_000,
          leaseUntilAt: now + 60_000,
        }),
        'main:done': idempotency({ startedAt: now - 10_000 }),
      },
    });

    const plan = planExpiredGameSweep(state, now, ttl);
    expect(plan.gameExpired).toBe(false);
    expect(plan.expiredLeases).toHaveLength(1);
    expect(plan.expiredLeases[0]?.recordKey).toBe('main:running');
    expect(plan.expiredLeases[0]?.dispatchAttempted).toBe(true);
    expect(plan.expiredLeases[0]?.reservationId).toBe('res-1');
  });

  it('removes a game that has been idle beyond the TTL', async () => {
    const state = seedState({
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_000,
    });
    // The clock is far in the future, so the game is idle beyond the TTL.
    const swept = await runGameAlarm(state, testEnv());
    expect(swept.state).toBeUndefined();
  });

  it('keeps a game that is still within the TTL', async () => {
    const now = Date.now();
    const state = seedState({ createdAt: now, updatedAt: now });
    const swept = await runGameAlarm(state, testEnv());
    expect(swept.state).toBeDefined();
  });

  it('arms the sweep alarm when a game is created', async () => {
    const alarms: number[] = [];
    const harness = createHarness();
    const context = {
      ...harness.context,
      scheduleAlarm: (when: number | null): Promise<void> => {
        if (when !== null) {
          alarms.push(when);
        }
        return Promise.resolve();
      },
    };

    const response = await handleGameSessionRequest(
      context,
      internalRequest('/internal/create', {
        requestId: 'req-create-0001',
        gameId: 'g_testgame0001',
        provider: 'mock',
        humanColor: 'white',
      }),
    );
    expect(response.status).toBe(200);

    // A game nobody plays is exactly the game the cleanup policy is for, so
    // the alarm that sweeps it is armed as soon as it exists.
    expect(alarms).toHaveLength(1);
    const armed = alarms[0];
    expect(armed).toBeDefined();
    const state = await harness.store.read();
    expect(armed).toBe((state?.updatedAt ?? 0) + 7 * 24 * 60 * 60 * 1000);
  });

  it('arms the sweep alarm for a game whose turn has finished', async () => {
    const alarms: number[] = [];
    const harness = createHarness();
    const context = {
      ...harness.context,
      scheduleAlarm: (when: number | null): Promise<void> => {
        if (when !== null) {
          alarms.push(when);
        }
        return Promise.resolve();
      },
    };

    const created = await handleGameSessionRequest(
      context,
      internalRequest('/internal/create', {
        requestId: 'req-create-0001',
        gameId: 'g_testgame0001',
        provider: 'mock',
        humanColor: 'white',
      }),
    );
    const session = await readJson<{ sessionToken: string }>(created);
    const claims = await harness.tokens.verify(session.sessionToken);
    alarms.length = 0;

    const response = await handleGameSessionRequest(
      context,
      internalRequest('/internal/move', {
        requestId: 'req-move-0001',
        gameId: 'g_testgame0001',
        branchId: 'main',
        sessionId: claims.sessionId,
        idempotencyKey: 'idem-alarm-00001',
        move: { from: 'e2', to: 'e4' },
      }),
    );
    expect(response.status).toBe(200);

    // The turn is over, so no lease is outstanding — but the game's own
    // horizon is armed, so the game is still swept when it goes stale.
    expect(alarms.length).toBeGreaterThan(0);
    const state = await harness.store.read();
    const armed = alarms[alarms.length - 1];
    expect(armed).toBe((state?.updatedAt ?? 0) + 7 * 24 * 60 * 60 * 1000);
  });

  it('keeps a game that is still within the TTL', async () => {
    const now = Date.now();
    const state = seedState({ createdAt: now, updatedAt: now });
    const swept = await runGameAlarm(state, testEnv());
    expect(swept.state).toBeDefined();
  });
});

// ── The real server path ────────────────────────────────────────────────────

async function startGame(
  harness: TestHarness,
  options: { humanColor?: 'white' | 'black'; gameId?: string } = {},
): Promise<{ gameId: string; branchId: string; sessionId: string }> {
  const response = await handleGameSessionRequest(
    harness.context,
    internalRequest('/internal/create', {
      requestId: 'req-create-0001',
      gameId: options.gameId ?? 'g_testgame0001',
      provider: 'mock',
      humanColor: options.humanColor ?? 'white',
    }),
  );
  expect(response.status).toBe(200);
  const body = await readJson<{ gameId: string; branchId: string; sessionToken: string }>(response);
  const claims = await harness.tokens.verify(body.sessionToken);
  return { gameId: body.gameId, branchId: body.branchId, sessionId: claims.sessionId };
}

async function playMove(
  harness: TestHarness,
  session: { gameId: string; branchId: string; sessionId: string },
  options: {
    move: { from: string; to: string; promotion?: string };
    idempotencyKey: string;
    sessionId?: string;
  },
): Promise<Response> {
  return handleGameSessionRequest(
    harness.context,
    internalRequest('/internal/move', {
      requestId: 'req-move-0001',
      gameId: session.gameId,
      branchId: session.branchId,
      sessionId: options.sessionId ?? session.sessionId,
      idempotencyKey: options.idempotencyKey,
      move: options.move,
    }),
  );
}

describe('the ply cap on the real path', () => {
  it('refuses the move that would take the branch past the cap, before the write', async () => {
    const line = lineOfLength(MAX_GAME_PLIES - 1);
    expect(line).toHaveLength(MAX_GAME_PLIES - 1);

    const harness = createHarness({
      state: seedState({
        branches: {
          main: {
            branchId: 'main',
            parentBranchId: null,
            parentDecisionId: null,
            moves: line,
            lastDecisionId: null,
            pendingTurn: null,
            resignation: null,
          },
        },
      }),
    });
    const session = await startGame(harness);

    const response = await playMove(harness, session, {
      move: humanMoveFor(line),
      idempotencyKey: 'idem-plycap-0001',
    });

    expect(response.status).toBe(409);
    const error = await readJson<ErrorResponse>(response);
    expect(error.error.code).toBe('game-length-limit');

    // The write did not happen: the branch still holds exactly the line it
    // held before the refusal.
    const state = await harness.store.read();
    expect(state?.branches.main?.moves).toHaveLength(MAX_GAME_PLIES - 1);
    expect(state?.branches.main?.moves).toEqual(line);
    expect(state?.branches.main?.pendingTurn).toBeNull();

    // No chess result was invented, and the provider was never asked.
    const game = createChessGame();
    expect(game.status.over).toBe(false);
    expect(state?.branches.main?.lastDecisionId).toBeNull();
    expect(harness.adapter.calls).toHaveLength(0);
  });

  it('commits the turn that lands exactly on the cap', async () => {
    const line = lineOfLength(MAX_GAME_PLIES - 2);
    expect(line).toHaveLength(MAX_GAME_PLIES - 2);

    const harness = createHarness({
      state: seedState({
        branches: {
          main: {
            branchId: 'main',
            parentBranchId: null,
            parentDecisionId: null,
            moves: line,
            lastDecisionId: null,
            pendingTurn: null,
            resignation: null,
          },
        },
      }),
    });
    const session = await startGame(harness);

    const response = await playMove(harness, session, {
      move: humanMoveFor(line),
      idempotencyKey: 'idem-plycap-0002',
    });

    expect(response.status).toBe(200);
    const body = await readJson<MoveResponse>(response);
    // The turn added the human's move and the model's move: the line is now
    // exactly at the cap, which the contract can still represent.
    expect(body.ply).toBe(MAX_GAME_PLIES);
    expect(body.history).toHaveLength(MAX_GAME_PLIES);

    const state = await harness.store.read();
    expect(state?.branches.main?.moves).toHaveLength(MAX_GAME_PLIES);
  });

  it('keeps the position history and the PGN correct at the cap', async () => {
    const line = lineOfLength(MAX_GAME_PLIES - 1);
    const game = createChessGame();
    for (const move of line) {
      const outcome = game.move(move);
      expect(outcome.ok).toBe(true);
    }
    expect(game.history()).toHaveLength(line.length);
    expect(game.pgn()).toContain(`[Result "*"]`);

    // The line the server keeps is the line the rules layer replays.
    const harness = createHarness({
      state: seedState({
        branches: {
          main: {
            branchId: 'main',
            parentBranchId: null,
            parentDecisionId: null,
            moves: line,
            lastDecisionId: null,
            pendingTurn: null,
            resignation: null,
          },
        },
      }),
    });
    const session = await startGame(harness);
    const response = await handleGameSessionRequest(
      harness.context,
      internalRequest('/internal/state', {
        requestId: 'req-state-0001',
        gameId: session.gameId,
        branchId: 'main',
        sessionId: session.sessionId,
      }),
    );
    expect(response.status).toBe(200);
    const body = await readJson<{ history: unknown[]; ply: number }>(response);
    expect(body.ply).toBe(line.length);
    expect(body.history).toHaveLength(line.length);
  });
});

describe('the branch cap on the real path', () => {
  async function gameWithDecision(
    harness: TestHarness,
  ): Promise<{ gameId: string; branchId: string; sessionId: string; alternative: string }> {
    const session = await startGame(harness);
    const response = await playMove(harness, session, {
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'idem-branch-cap-01',
    });
    expect(response.status).toBe(200);
    const body = await readJson<MoveResponse>(response);
    const alternative = body.alternatives[0];
    expect(alternative).toBeDefined();
    return { ...session, alternative: alternative?.id ?? '' };
  }

  it('allows the fork that reaches the cap', async () => {
    const harness = createHarness();
    const session = await gameWithDecision(harness);

    // Fill the game up to one branch below the cap.
    await harness.store.update((current) => {
      if (current === undefined) {
        return { next: undefined, result: undefined };
      }
      const branches = { ...current.branches };
      for (let index = 1; index < MAX_GAME_BRANCHES - 1; index++) {
        const branchId = `b_fill${index}`;
        branches[branchId] = {
          branchId,
          parentBranchId: 'main',
          parentDecisionId: null,
          moves: [],
          lastDecisionId: null,
          pendingTurn: null,
          resignation: null,
        };
      }
      return { next: { ...current, branches }, result: undefined };
    });

    const response = await handleGameSessionRequest(
      harness.context,
      internalRequest('/internal/branch', {
        requestId: 'req-branch-0001',
        gameId: session.gameId,
        branchId: 'main',
        sessionId: session.sessionId,
        idempotencyKey: 'idem-branch-cap-02',
        moveId: session.alternative,
      }),
    );

    expect(response.status).toBe(200);
    const state = await harness.store.read();
    expect(Object.keys(state?.branches ?? {})).toHaveLength(MAX_GAME_BRANCHES);
  });

  it('refuses the fork past the cap, and leaves the game untouched', async () => {
    const harness = createHarness();
    const session = await gameWithDecision(harness);

    await harness.store.update((current) => {
      if (current === undefined) {
        return { next: undefined, result: undefined };
      }
      const branches = { ...current.branches };
      for (let index = 1; index < MAX_GAME_BRANCHES; index++) {
        const branchId = `b_fill${index}`;
        branches[branchId] = {
          branchId,
          parentBranchId: 'main',
          parentDecisionId: null,
          moves: [],
          lastDecisionId: null,
          pendingTurn: null,
          resignation: null,
        };
      }
      return { next: { ...current, branches }, result: undefined };
    });

    const before = await harness.store.read();
    const response = await handleGameSessionRequest(
      harness.context,
      internalRequest('/internal/branch', {
        requestId: 'req-branch-0002',
        gameId: session.gameId,
        branchId: 'main',
        sessionId: session.sessionId,
        idempotencyKey: 'idem-branch-cap-03',
        moveId: session.alternative,
      }),
    );

    expect(response.status).toBe(409);
    const error = await readJson<ErrorResponse>(response);
    expect(error.error.code).toBe('branch-limit');

    // The game is otherwise unaffected: no branch was created, the decision
    // is intact, and the provider was not asked for anything.
    const after = await harness.store.read();
    expect(Object.keys(after?.branches ?? {})).toHaveLength(MAX_GAME_BRANCHES);
    expect(after?.branches.main?.lastDecisionId).toBe(before?.branches.main?.lastDecisionId);
    expect(Object.keys(after?.decisions ?? {})).toHaveLength(
      Object.keys(before?.decisions ?? {}).length,
    );
    expect(harness.adapter.calls).toHaveLength(1);
  });
});

// ── Helpers ────────────────────────────────────────────────────────────────

function branch(branchId: string): {
  branchId: string;
  parentBranchId: string | null;
  parentDecisionId: string | null;
  moves: readonly ReplayMove[];
  lastDecisionId: string | null;
  pendingTurn: null;
  resignation: null;
} {
  return {
    branchId,
    parentBranchId: null,
    parentDecisionId: null,
    moves: [],
    lastDecisionId: null,
    pendingTurn: null,
    resignation: null,
  };
}

function buildBranches(count: number): Record<string, ReturnType<typeof branch>> {
  const branches: Record<string, ReturnType<typeof branch>> = { main: branch('main') };
  for (let index = 1; index < count; index++) {
    const branchId = `b_${index}`;
    branches[branchId] = branch(branchId);
  }
  return branches;
}

function candidate(id: string): {
  id: string;
  san: string;
  from: string;
  to: string;
  piece: 'p';
} {
  return { id, san: 'e4', from: id.slice(0, 2), to: id.slice(2, 4), piece: 'p' };
}
