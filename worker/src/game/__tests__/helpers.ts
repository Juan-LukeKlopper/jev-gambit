/**
 * Test helpers for the game service.
 *
 * Nothing in this directory talks to a real provider: the registry is
 * replaced with a recording adapter, and the Durable Object storage is
 * replaced with the in-memory store. The suite therefore runs on Node, with
 * no runtime and no credentials.
 */

import type {
  DecisionAdapter,
  DecisionContext,
  DecisionInput,
  DecisionResult,
  ProviderCapabilities,
} from '@jevs-gambit/contracts';
import { DEFAULT_POSITION, type ReplayMove } from '@jevs-gambit/chess-core';

import type { ProviderRegistry } from '../../providers/index.js';
import type { WorkerEnv } from '../../env.js';
import { createSessionTokens, type SessionTokens } from '../../services/session.js';
import type { GameSessionContext } from '../handler.js';
import { MemoryGameStore } from '../store.js';
import type { GameState } from '../state.js';

/** A signing key long enough for the keyring to accept. */
export const TEST_SIGNING_KEY = 'test-signing-key-for-the-game-service-0123456789';

/** The environment the tests run against. */
export function testEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    STATE_SIGNING_KEY: TEST_SIGNING_KEY,
    STATE_SIGNING_KEY_ID: 'k1',
    ...overrides,
  };
}

/** How a recording adapter picks its move. */
export type Selector = (input: DecisionInput) => string;

/**
 * A provider adapter that records every call.
 *
 * The number of calls is the thing the tests assert on: "the provider was
 * never called" is a claim about behaviour, not about a return value.
 */
export class RecordingAdapter implements DecisionAdapter {
  readonly providerId = 'mock' as const;
  readonly capabilities: ProviderCapabilities;
  readonly calls: DecisionInput[] = [];
  readonly contexts: DecisionContext[] = [];
  #selector: Selector;
  #waitFor: Promise<void> | undefined;
  #onCall: (() => void) | undefined;

  constructor(options: { selector?: Selector; billable?: boolean } = {}) {
    this.#selector = options.selector ?? ((input) => input.legalMoves[0]?.id ?? '');
    this.capabilities = {
      id: 'mock',
      label: 'Recording test provider',
      supportsProbabilities: true,
      supportsByok: false,
      requiresAccountId: false,
      models: ['test-model'],
      billable: options.billable ?? false,
    };
  }

  /** Replaces the selection rule. */
  select(selector: Selector): void {
    this.#selector = selector;
  }

  /** Makes the adapter wait for `gate` before answering. */
  waitFor(gate: Promise<void>, onCall?: () => void): void {
    this.#waitFor = gate;
    this.#onCall = onCall;
  }

  async decideMove(input: DecisionInput, context: DecisionContext): Promise<DecisionResult> {
    this.calls.push(input);
    this.contexts.push(context);
    this.#onCall?.();
    if (this.#waitFor !== undefined) {
      await this.#waitFor;
    }
    const probabilities: Record<string, number> = {};
    for (const move of input.legalMoves) {
      probabilities[move.id] = 0.5;
    }
    return {
      selectedId: this.#selector(input),
      provider: 'mock',
      model: 'test-model',
      latencyMs: 7,
      probabilities,
    };
  }
}

/** A registry that serves a single recording adapter. */
export function testRegistry(adapter: DecisionAdapter): ProviderRegistry {
  return {
    get: (id) => (id === 'mock' ? adapter : undefined),
    list: () => [],
    isConfigured: () => true,
    demoMode: () => true,
    modelFor: () => 'test-model',
  };
}

/** A handler context backed by the in-memory store. */
export interface TestHarness {
  readonly context: GameSessionContext;
  readonly store: MemoryGameStore;
  readonly adapter: RecordingAdapter;
  readonly tokens: SessionTokens;
  readonly env: WorkerEnv;
}

/** Builds a harness for the game handler. */
export function createHarness(
  options: {
    selector?: Selector;
    billable?: boolean;
    env?: WorkerEnv;
    state?: GameState;
  } = {},
): TestHarness {
  const env = options.env ?? testEnv();
  const adapter = new RecordingAdapter({
    ...(options.selector === undefined ? {} : { selector: options.selector }),
    ...(options.billable === undefined ? {} : { billable: options.billable }),
  });
  const store = new MemoryGameStore(options.state);
  const tokens = createSessionTokens(env);
  const context: GameSessionContext = {
    env,
    store,
    registry: testRegistry(adapter),
    tokens,
    expectedGameId: undefined,
  };
  return { context, store, adapter, tokens, env };
}

/** Splits a move identifier back into its squares. */
export function parseMoveId(id: string): {
  from: string;
  to: string;
  promotion?: string;
} {
  return {
    from: id.slice(0, 2),
    to: id.slice(2, 4),
    ...(id.length > 4 ? { promotion: id.slice(4) } : {}),
  };
}

/** Builds an internal request for the Durable Object. */
export function internalRequest(path: string, payload: unknown): Request {
  return new Request(`https://game.internal${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

/** The JSON body of a response. */
export async function readJson<T>(response: Response): Promise<T> {
  return (await response.json());
}

/** A minimal game state, for tests that need to start from a known position. */
export function seedState(overrides: Partial<GameState> = {}): GameState {
  return {
    gameId: 'g_testgame0001',
    provider: 'mock',
    humanColor: 'white',
    startFen: DEFAULT_POSITION,
    sessionId: 'session-under-test',
    createdAt: 1_700_000_000_000,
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
    budget: { used: 0, windowStartedAt: 1_700_000_000_000 },
    ...overrides,
  };
}

/** The moves of a scholar's mate, which ends the game. */
export const SCHOLARS_MATE: readonly ReplayMove[] = [
  { from: 'e2', to: 'e4' },
  { from: 'e7', to: 'e5' },
  { from: 'f1', to: 'c4' },
  { from: 'b8', to: 'c6' },
  { from: 'd1', to: 'h5' },
  { from: 'g8', to: 'f6' },
  { from: 'h5', to: 'f7' },
];
