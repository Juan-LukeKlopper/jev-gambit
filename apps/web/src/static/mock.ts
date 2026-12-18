/**
 * The deterministic mock provider, in browser JS.
 *
 * The selection is derived from a stable hash of the position's FEN and the
 * sorted candidate identifiers, exactly as the Worker's mock adapter does, so
 * the free demo behaves the same in both builds and needs no network or key.
 */

import type { LegalMove } from '@jevs-gambit/contracts';

/** Models this provider answers under. */
export const MOCK_MODELS = ['mock-deterministic', 'mock'] as const;

/** The model reported when the caller asks for something else. */
export const MOCK_DEFAULT_MODEL = 'mock-deterministic';

/** The deterministic decision the mock made. */
export interface MockDecision {
  readonly selectedId: string;
  readonly probabilities: Record<string, number>;
  readonly confidence: number;
  readonly model: string;
  readonly latencyMs: number;
}

/** FNV-1a, 32-bit; stable across runtimes. */
export function stableHash(input: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** The key the mock's deterministic behaviour is derived from. */
export function mockDecisionKey(fen: string, candidateIds: readonly string[]): string {
  return `${fen}|${[...candidateIds].sort().join(',')}`;
}

function candidateWeight(fen: string, candidateId: string): number {
  return 1 + (stableHash(`${fen}|${candidateId}`) % 1000) / 1000;
}

function buildDistribution(
  fen: string,
  candidateIds: readonly string[],
  selectedId: string,
): Record<string, number> {
  const weights = new Map<string, number>();
  for (const id of candidateIds) {
    weights.set(id, candidateWeight(fen, id) * (id === selectedId ? 3 : 1));
  }

  let total = 0;
  for (const weight of weights.values()) {
    total += weight;
  }

  const probabilities: Record<string, number> = {};
  for (const id of candidateIds) {
    const weight = weights.get(id) ?? 1;
    probabilities[id] = Math.round((weight / total) * 1_000_000) / 1_000_000;
  }

  const residual = 1 - candidateIds.reduce((sum, id) => sum + (probabilities[id] ?? 0), 0);
  const selectedProbability = (probabilities[selectedId] ?? 0) + residual;

  if (selectedProbability > 1) {
    probabilities[selectedId] = 1;
  } else if (selectedProbability < 0) {
    probabilities[selectedId] = 0;
  } else {
    probabilities[selectedId] = selectedProbability;
  }

  return probabilities;
}

/** Chooses the mock's move from the legal candidates, deterministically. */
export function decideMock(
  fen: string,
  legalMoves: readonly LegalMove[],
  requestedModel: string = MOCK_DEFAULT_MODEL,
): MockDecision {
  const startedAt = Date.now();
  const candidateIds = legalMoves.map((move) => move.id);
  if (candidateIds.length === 0) {
    throw new Error('The mock was asked to move in a position with no legal moves.');
  }

  const sortedIds = [...candidateIds].sort();
  const key = mockDecisionKey(fen, sortedIds);
  const index = stableHash(key) % sortedIds.length;
  const selectedId = sortedIds[index];
  if (selectedId === undefined) {
    throw new Error('The mock could not index its candidate set.');
  }

  const probabilities = buildDistribution(fen, candidateIds, selectedId);
  const model = (MOCK_MODELS as readonly string[]).includes(requestedModel)
    ? requestedModel
    : MOCK_DEFAULT_MODEL;

  return {
    selectedId,
    probabilities,
    confidence: probabilities[selectedId] ?? 0,
    model,
    latencyMs: Math.max(0, Date.now() - startedAt),
  };
}
