/**
 * Turning a provider choice into the decision record the timeline shows.
 *
 * The candidate set is always generated locally from chess-core. The provider
 * only names one identifier from that set; this module verifies the name is
 * actually one of the offered identifiers and derives the ranked alternatives
 * from the provider's own distribution.
 */

import type { Alternative, DecisionSummary, LegalMove, ProviderId } from '@jevs-gambit/contracts';

import { ApiError } from '../api/errors.js';

/** The maximum number of alternatives the contract allows. */
export const MAX_ALTERNATIVES = 64;

/** The validated provider outcome before it is turned into a move. */
export interface ProviderDecision {
  readonly provider: ProviderId;
  readonly model: string;
  readonly selectedId: string;
  readonly probabilities?: Readonly<Record<string, number>>;
  readonly confidence?: number;
  readonly latencyMs: number;
  readonly inputTokens?: number;
}

function clampProbability(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

/**
 * Looks the provider's chosen identifier up in the locally generated legal
 * move set. A name that was never offered fails closed.
 */
export function resolveSelectedMove(
  legalMoves: readonly LegalMove[],
  selectedId: string,
): LegalMove {
  const selected = legalMoves.find((move) => move.id === selectedId);
  if (selected === undefined) {
    throw new ApiError(
      'http',
      'Jev chose a move that was not among the legal moves it was offered. The move was not played.',
      { code: 'invalid-provider-selection', status: 502 },
    );
  }
  return selected;
}

/**
 * Builds the ranked alternatives: every other legal move, most preferred
 * first, with the candidate order breaking ties.
 */
export function buildAlternatives(
  legalMoves: readonly LegalMove[],
  selectedId: string,
  probabilities: Readonly<Record<string, number>> | undefined,
): Alternative[] {
  const alternatives: Alternative[] = legalMoves
    .filter((move) => move.id !== selectedId)
    .map((move) => ({
      id: move.id,
      san: move.san,
      probability: clampProbability(probabilities?.[move.id] ?? 0),
    }));

  alternatives.sort((left, right) => right.probability - left.probability);
  return alternatives.slice(0, MAX_ALTERNATIVES);
}

/** Builds the client-facing decision summary for one turn. */
export function buildDecisionSummary(
  decision: ProviderDecision,
  alternatives: readonly Alternative[],
): DecisionSummary {
  return {
    provider: decision.provider,
    model: decision.model,
    selectedId: decision.selectedId,
    ...(decision.confidence === undefined ? {} : { confidence: decision.confidence }),
    alternatives: alternatives.map((alternative) => ({ ...alternative })),
    latencyMs: Math.max(0, Math.round(decision.latencyMs)),
    ...(decision.inputTokens === undefined ? {} : { inputTokens: decision.inputTokens }),
    hasProbabilities: decision.probabilities !== undefined,
  };
}
