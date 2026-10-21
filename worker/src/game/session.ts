/**
 * The Durable Object that owns a game.
 *
 * One instance per game. It holds the authoritative state — the game
 * metadata, the branch tree, the decision records, the idempotency records
 * and the budget — and it is the only thing that mutates them.
 *
 * The class itself is deliberately thin. All of the behaviour lives in
 * {@link handleGameSessionRequest}, which takes its environment and its
 * storage explicitly, so that the same code can be tested on Node against
 * an in-memory store.
 */

import type { WorkerEnv } from '../env.js';
import { providerRegistryFor } from '../services/provider.js';
import { createSessionTokens } from '../services/session.js';

import { handleGameSessionRequest, type GameSessionContext } from './handler.js';
import { DurableObjectGameStore } from './store.js';

export class GameSession {
  readonly #context: GameSessionContext;

  constructor(ctx: DurableObjectState, env: WorkerEnv) {
    this.#context = {
      env,
      store: new DurableObjectGameStore(ctx.storage),
      registry: providerRegistryFor(env),
      tokens: createSessionTokens(env),
      expectedGameId: ctx.id.name,
    };
  }

  async fetch(request: Request): Promise<Response> {
    return handleGameSessionRequest(this.#context, request);
  }
}
