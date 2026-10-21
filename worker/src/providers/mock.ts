/**
 * The deterministic mock provider.
 *
 * It implements the same {@link DecisionAdapter} interface as the billable
 * providers, needs no credential, makes no network call and always returns
 * the same answer for the same position. That makes it safe to use in tests,
 * in local development and as the application's demo mode.
 *
 * The selection is derived from a stable hash of the position's FEN together
 * with the sorted candidate identifiers, so:
 *
 *  - the same position always produces the same move;
 *  - different positions behave differently;
 *  - the result does not depend on the order in which the candidates happen
 *    to be listed.
 *
 * The provider returns a complete probability distribution over every
 * candidate, with the selected move ranked first.
 */

import type {
  DecisionAdapter,
  DecisionContext,
  DecisionInput,
  DecisionResult,
  ProviderCapabilities,
} from '@jevs-gambit/contracts';
import { isProviderError, providerError } from './errors.js';
import { logProviderEvent } from './log.js';

/** Models this provider answers under. */
export const MOCK_MODELS = ['mock-deterministic', 'mock'] as const;

/** The model reported when the caller asks for something else. */
export const MOCK_DEFAULT_MODEL = 'mock-deterministic';

const MOCK_MODEL_SET: ReadonlySet<string> = new Set(MOCK_MODELS);

/** The adapter's static capabilities. */
export const MOCK_CAPABILITIES: ProviderCapabilities = {
  id: 'mock',
  label: 'Mock (deterministic)',
  supportsProbabilities: true,
  supportsByok: false,
  requiresAccountId: false,
  models: MOCK_MODELS,
  billable: false,
};

/** Options for {@link createMockAdapter}. */
export interface MockAdapterOptions {
  /** Artificial delay before answering, in milliseconds. Zero by default. */
  readonly latencyMs?: number;
}

/**
 * FNV-1a, 32 bit. Small, fast and — crucially — stable across runtimes and
 * releases, which is what "deterministic" has to mean here.
 */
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

/**
 * The mock's raw, unnormalised preference for a single candidate, in
 * `[1, 2)`.
 */
function candidateWeight(fen: string, candidateId: string): number {
  return 1 + (stableHash(`${fen}|${candidateId}`) % 1000) / 1000;
}

/**
 * Builds the mock's distribution.
 *
 * The selected move is given a weight that is strictly larger than any other
 * candidate's, so it is always the maximum of the returned distribution.
 */
function buildDistribution(fen: string, candidateIds: readonly string[], selectedId: string) {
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

  // Make the distribution sum to exactly one after rounding.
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

/** Creates the deterministic mock decision adapter. */
export function createMockAdapter(options: MockAdapterOptions = {}): DecisionAdapter {
  const latencyMs = options.latencyMs ?? 0;

  return {
    providerId: 'mock',
    capabilities: MOCK_CAPABILITIES,

    async decideMove(input: DecisionInput, context: DecisionContext): Promise<DecisionResult> {
      const model = MOCK_MODEL_SET.has(context.model) ? context.model : MOCK_DEFAULT_MODEL;
      const startedAt = Date.now();

      try {
        if (context.signal.aborted) {
          throw providerError('timeout', 'mock', 'mock request was aborted by the caller');
        }

        if (latencyMs > 0) {
          await new Promise<void>((resolve) => {
            setTimeout(() => {
              resolve();
            }, latencyMs);
          });
        }

        if (context.signal.aborted) {
          throw providerError('timeout', 'mock', 'mock request was aborted by the caller');
        }

        const candidateIds = input.legalMoves.map((move) => move.id);
        if (candidateIds.length === 0) {
          throw providerError('unknown', 'mock', 'candidate set was empty');
        }

        // The selection depends on the *set* of candidates, not on the order
        // in which the server happened to list them.
        const sortedIds = [...candidateIds].sort();
        const key = mockDecisionKey(input.position.fen, sortedIds);
        const index = stableHash(key) % sortedIds.length;
        const selectedId = sortedIds[index];
        if (selectedId === undefined) {
          throw providerError('unknown', 'mock', 'candidate set could not be indexed');
        }

        const probabilities = buildDistribution(input.position.fen, candidateIds, selectedId);
        const confidence = probabilities[selectedId] ?? 0;

        const result: DecisionResult = {
          selectedId,
          probabilities,
          confidence,
          provider: 'mock',
          model,
          latencyMs: Date.now() - startedAt,
        };

        logProviderEvent({
          provider: 'mock',
          outcome: 'success',
          model,
          requestId: context.requestId,
          latencyMs: result.latencyMs,
          selectedId,
        });

        return result;
      } catch (error: unknown) {
        logProviderEvent({
          provider: 'mock',
          outcome: 'error',
          model,
          requestId: context.requestId,
          errorKind: isProviderError(error) ? error.kind : 'unknown',
        });
        throw error;
      }
    },
  };
}
