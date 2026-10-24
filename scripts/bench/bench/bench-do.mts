/**
 * A Durable Object that exists only to measure the store.
 *
 * The application's own `GameSession` object answers requests; it does not
 * expose its storage. To measure the *store round trip* — the real
 * `DurableObjectGameStore` against real Durable Object storage — this
 * object does exactly that and nothing else: it reads, it writes, and it
 * reports how long each took.
 *
 * The timing happens **inside** the object, so the number reported is the
 * storage cost and not the cost of the request that reached it.
 *
 * The Workers runtime's clock has a resolution of one millisecond, so a
 * single read (which takes a fraction of a millisecond) cannot be timed.
 * Every endpoint therefore performs a *batch* of operations and reports the
 * mean, together with the batch size, so the reader can judge the error.
 */

import { DurableObjectGameStore } from '../../../worker/src/game/store.js';
import type { GameState } from '../../../worker/src/game/state.js';

/** How many moves the measured branch holds. */
const BRANCH_PLIES = 400;

/** How many decision records the measured state holds. */
const DECISION_RECORDS = 12;

/** How many idempotency records the measured state holds. */
const IDEMPOTENCY_RECORDS = 20;

const NOW = 1_700_000_000_000;

/**
 * A state of the size the server really keeps.
 *
 * The shape is the one in `worker/src/game/state.ts`; the contents are
 * synthetic, because what matters here is the *size* of the value that is
 * written and read, not what it means.
 */
function measuredState(): GameState {
  const moves = [];
  for (let index = 0; index < BRANCH_PLIES; index += 1) {
    const from = `abcdefgh`[index % 8] ?? 'a';
    const rank = (Math.floor(index / 8) % 8) + 1;
    const to = `abcdefgh`[(index + 3) % 8] ?? 'd';
    const toRank = (Math.floor(index / 8) % 8) + 1;
    moves.push({ from: `${from}${rank}`, to: `${to}${toRank}` });
  }

  const decisions: Record<string, GameState['decisions'][string]> = {};
  for (let index = 0; index < DECISION_RECORDS; index += 1) {
    const id = `dec-${index.toString().padStart(8, '0')}`;
    decisions[id] = {
      id,
      branchId: 'main',
      movesBefore: moves.slice(0, index * 2),
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      candidates: [],
      selectedId: 'e2e4',
      alternatives: [],
      probabilityById: {},
      provider: 'mock',
      model: 'mock-deterministic',
      confidence: 0.5,
      hasProbabilities: false,
      latencyMs: 1,
      inputTokens: undefined,
      ply: index * 2,
      recordedAt: NOW - index * 1000,
      compacted: false,
    };
  }

  const idempotency: Record<string, GameState['idempotency'][string]> = {};
  for (let index = 0; index < IDEMPOTENCY_RECORDS; index += 1) {
    const key = `idem-${index.toString().padStart(8, '0')}`;
    idempotency[key] = {
      status: 'completed',
      fingerprint: `fp-${index.toString().padStart(8, '0')}`,
      branchId: 'main',
      sessionId: 'bench-session',
      startedAt: NOW - index * 1000,
      response: null,
      statusCode: 200,
      turnState: 'committed',
    };
  }

  return {
    gameId: 'bench-game-00000000',
    provider: 'mock',
    humanColor: 'white',
    startFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    sessionId: 'bench-session',
    createdAt: NOW - 3_600_000,
    updatedAt: NOW,
    branches: {
      main: {
        branchId: 'main',
        parentBranchId: null,
        parentDecisionId: null,
        moves,
        lastDecisionId: `dec-${(DECISION_RECORDS - 1).toString().padStart(8, '0')}`,
        pendingTurn: null,
        resignation: null,
      },
    },
    decisions,
    idempotency,
    budget: { used: 0, windowStartedAt: NOW - 3_600_000 },
  };
}

/** The Durable Object the benchmark drives. */
export class BenchStore {
  readonly #ctx: DurableObjectState;

  constructor(ctx: DurableObjectState) {
    this.#ctx = ctx;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const operations = readOperations(url);
    const store = new DurableObjectGameStore(this.#ctx.storage);

    if (url.pathname === '/seed') {
      const state = measuredState();
      const started = performance.now();
      await store.update(() => ({ next: state, result: undefined }));
      const elapsed = performance.now() - started;
      return json({ operation: 'seed', totalMs: elapsed, perOpMs: elapsed, operations: 1 });
    }

    if (url.pathname === '/read') {
      const started = performance.now();
      for (let index = 0; index < operations; index += 1) {
        await store.read();
      }
      const elapsed = performance.now() - started;
      return json({
        operation: 'read',
        totalMs: elapsed,
        perOpMs: elapsed / operations,
        operations,
      });
    }

    if (url.pathname === '/write') {
      const state = measuredState();
      const started = performance.now();
      for (let index = 0; index < operations; index += 1) {
        await store.update((current) => ({ next: current ?? state, result: undefined }));
      }
      const elapsed = performance.now() - started;
      return json({
        operation: 'write',
        totalMs: elapsed,
        perOpMs: elapsed / operations,
        operations,
      });
    }

    if (url.pathname === '/roundtrip') {
      const state = measuredState();
      const started = performance.now();
      for (let index = 0; index < operations; index += 1) {
        await store.read();
        await store.update((current) => ({ next: current ?? state, result: undefined }));
      }
      const elapsed = performance.now() - started;
      return json({
        operation: 'roundtrip',
        totalMs: elapsed,
        perOpMs: elapsed / operations,
        operations,
      });
    }

    return json({ error: 'unknown-route' }, 404);
  }
}

/** How many operations a batch should perform. */
function readOperations(url: URL): number {
  const raw = url.searchParams.get('k');
  if (raw === null) {
    return 1;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return 1;
  }
  return Math.min(1000, Math.floor(parsed));
}

/** A JSON response. */
function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}
