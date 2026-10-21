/**
 * Turning a provider's answer into a decision the rest of the application
 * can trust.
 *
 * The single most important function here is
 * {@link resolveSelectedCandidate}. A provider returns a move *identifier*;
 * the server must check that identifier against the candidate set it
 * generated itself, and must apply the move it looked up — never one it
 * reconstructed from the response. If the identifier is not a candidate, the
 * turn fails closed. There is no fallback move, and the provider's answer is
 * never reported as the model's decision.
 */

import type { Alternative, DecisionSummary, LegalMove } from '@jevs-gambit/contracts';

import { GameError } from './errors.js';
import type { DecisionRecord } from './state.js';

/** The maximum number of alternatives the contract allows. */
export const MAX_ALTERNATIVES = 64;

/** Builds the candidate lookup used to validate a provider's answer. */
export function buildCandidateMap(candidates: readonly LegalMove[]): Map<string, LegalMove> {
  const byId = new Map<string, LegalMove>();
  for (const candidate of candidates) {
    byId.set(candidate.id, candidate);
  }
  return byId;
}

/**
 * Looks the provider's selection up in the candidate set.
 *
 * @throws GameError with code `invalid-provider-selection` when the provider
 * named something that was never offered.
 */
export function resolveSelectedCandidate(
  candidates: readonly LegalMove[],
  selectedId: string,
): LegalMove {
  const selected = buildCandidateMap(candidates).get(selectedId);
  if (selected === undefined) {
    throw new GameError(
      'invalid-provider-selection',
      'The model chose a move that is not legal in this position.',
      `selected id was not among ${candidates.length} candidates`,
    );
  }
  return selected;
}

/** Keeps a probability inside the range the contract allows. */
function clampProbability(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

/**
 * Builds the ranked list of alternatives the model considered but did not
 * play.
 *
 * The selected move is excluded: an "alternative" is by definition a move
 * that was not played. The list is ordered by the model's own preference,
 * and the candidate order breaks ties, so the result is deterministic.
 */
export function buildAlternatives(
  candidates: readonly LegalMove[],
  selectedId: string,
  probabilityById: Readonly<Record<string, number>>,
): Alternative[] {
  const alternatives: Alternative[] = candidates
    .filter((candidate) => candidate.id !== selectedId)
    .map((candidate) => ({
      id: candidate.id,
      san: candidate.san,
      probability: clampProbability(probabilityById[candidate.id] ?? 0),
    }));

  alternatives.sort((left, right) => right.probability - left.probability);
  return alternatives.slice(0, MAX_ALTERNATIVES);
}

/** Builds the client-facing summary of a recorded decision. */
export function buildDecisionSummary(record: DecisionRecord): DecisionSummary {
  return {
    provider: record.provider,
    model: record.model,
    selectedId: record.selectedId,
    ...(record.confidence === undefined ? {} : { confidence: record.confidence }),
    alternatives: record.alternatives.map((alternative) => ({ ...alternative })),
    latencyMs: record.latencyMs,
    ...(record.inputTokens === undefined ? {} : { inputTokens: record.inputTokens }),
    hasProbabilities: record.hasProbabilities,
  };
}
