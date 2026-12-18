/**
 * The model turn: ask the provider, check the answer, apply the move.
 *
 * This is the only place in the application where an outbound, billable
 * request is made. It is deliberately small:
 *
 *  1. build the decision input from the server's position and the server's
 *     candidate set;
 *  2. call the adapter with a bounded timeout and a caller-bound signal;
 *  3. look the returned identifier up in the candidate set — if it is not
 *     there, the turn fails closed.
 *
 * The move that is applied is the one the server looked up, never one
 * reconstructed from the provider's answer.
 */

import {
  ProviderError,
  type DecisionContext,
  type DecisionInput,
  type DecisionResult,
  type ProviderId,
  type ResolvedCredential,
} from '@jevs-gambit/contracts';
import type { DecisionState, JevStyle, LegalMove, Alternative } from '@jevs-gambit/contracts';
import type { ProviderRegistry } from '../providers/index.js';

import { GameError } from './errors.js';

/** Lease length for an in-flight turn (CON-P2-003). */
export const LEASE_MS = 120_000;
import { buildAlternatives, resolveSelectedCandidate } from './decision.js';

/** Everything one model turn needs. */
export interface ModelTurnRequest {
  readonly registry: ProviderRegistry;
  readonly provider: ProviderId;
  /** The model identifier to request, from the registry. */
  readonly model: string;
  readonly requestId: string;
  /** Aborted when the request ends or the client disconnects. */
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
  /** The visitor's own credential, when one was supplied. */
  readonly credential: ResolvedCredential | undefined;
  /** The position, as the server sees it. */
  readonly position: DecisionState;
  /** The complete legal candidate set, as the server sees it. */
  readonly candidates: readonly LegalMove[];
  /** The game's play style, passed through to the provider. */
  readonly style: JevStyle;
}

/** What a model turn produced. */
export interface ModelTurn {
  /** The candidate the provider chose, looked up in the candidate set. */
  readonly selected: LegalMove;
  /** The candidates it did not choose, most preferred first. */
  readonly alternatives: readonly Alternative[];
  /** The provider's distribution, restricted to the candidates. */
  readonly probabilityById: Readonly<Record<string, number>>;
  readonly confidence: number | undefined;
  /** The exact model version that answered. */
  readonly model: string;
  readonly latencyMs: number;
  readonly inputTokens: number | undefined;
  /** False when the provider returned no distribution at all. */
  readonly hasProbabilities: boolean;
}

/**
 * Runs one model turn.
 *
 * @throws ProviderError when the provider fails; the caller maps the kind
 * onto an error code.
 * @throws GameError `invalid-provider-selection` when the provider names a
 * move that was never offered.
 */
export async function runModelTurn(request: ModelTurnRequest): Promise<ModelTurn> {
  const adapter = request.registry.get(request.provider);
  if (adapter === undefined) {
    throw new GameError(
      'provider-not-configured',
      'That model provider is not configured for this deployment.',
      `no adapter for provider ${request.provider}`,
    );
  }

  if (request.candidates.length === 0) {
    throw new GameError(
      'internal-error',
      'The model was asked to move in a position with no legal moves.',
      'empty candidate set',
    );
  }

  const input: DecisionInput = {
    position: request.position,
    legalMoves: [...request.candidates],
    style: request.style,
  };

  const context: DecisionContext = {
    requestId: request.requestId,
    signal: request.signal,
    timeoutMs: request.timeoutMs,
    model: request.model,
    ...(request.credential === undefined ? {} : { credential: request.credential }),
  };

  let result: DecisionResult;
  try {
    result = await adapter.decideMove(input, context);
  } catch (error: unknown) {
    if (error instanceof ProviderError) {
      throw error;
    }
    throw new GameError(
      'provider-error',
      'The model provider returned an answer that could not be used.',
      error instanceof Error ? error.name : 'unknown',
    );
  }

  const selected = resolveSelectedCandidate(request.candidates, result.selectedId);
  const probabilityById = result.probabilities ?? {};
  const alternatives = buildAlternatives(request.candidates, selected.id, probabilityById);

  return {
    selected,
    alternatives,
    probabilityById,
    confidence: result.confidence,
    model: result.model,
    latencyMs: result.latencyMs,
    inputTokens: result.inputTokens,
    hasProbabilities: result.probabilities !== undefined,
  };
}
