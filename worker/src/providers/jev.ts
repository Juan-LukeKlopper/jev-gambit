/**
 * TypeSafe Jev adapter.
 *
 * Wire contract (verified against the provider's live documentation on
 * 2026-10-21):
 *
 *   POST https://api.typesafe.ai/v1/systemone
 *   Authorization: Bearer <TYPESAFE_API_KEY>
 *
 *   { "model": "jev-latest",
 *     "state": { ... },
 *     "questions": { "move": { "type": "choice", "instructions": "...",
 *                                "criteria": { "<move id>": "<description>" } } } }
 *
 * The response answers with `answers.move.choice` (the selected option
 * name), `answers.move.confidence` and `answers.move.probabilities` (an
 * object keyed by option name). The `model` field in the response is the
 * exact version that answered and may differ from the requested alias.
 *
 * The `criteria` map accepts at most 255 options and at least one; the
 * option name must be the move identifier.
 */

import type {
  DecisionAdapter,
  DecisionContext,
  DecisionInput,
  DecisionResult,
  ProviderCapabilities,
} from '@jevs-gambit/contracts';
import { readString, type WorkerEnv } from '../env.js';
import {
  CHOICE_QUESTION_ID,
  filterProbabilities,
  parseChoiceModelOutput,
  selectCandidate,
} from './choice.js';
import { resolveCredential } from './credentials.js';
import { isProviderError, unusableCandidateSetError } from './errors.js';
import { postJson, type FetchLike } from './http.js';
import { logProviderEvent } from './log.js';
import { JEV_MODELS, resolveModel } from './models.js';
import { buildInstructions, buildJevCriteria, buildStatePayload } from './state.js';

/** The production System One endpoint. */
export const JEV_ENDPOINT = 'https://api.typesafe.ai/v1/systemone';

/** The documented maximum number of options in a choice question. */
export const JEV_MAX_OPTIONS = 255;

/** Options for {@link createJevAdapter}. */
export interface JevAdapterOptions {
  readonly env: WorkerEnv;
  /** Overrides the global `fetch`; used by tests. */
  readonly fetchImpl?: FetchLike | undefined;
}

/** The adapter's static capabilities. */
export const JEV_CAPABILITIES: ProviderCapabilities = {
  id: 'jev',
  label: 'Jev (TypeSafe)',
  supportsProbabilities: true,
  supportsByok: true,
  requiresAccountId: false,
  models: JEV_MODELS,
  billable: true,
};

/** Creates the TypeSafe Jev decision adapter. */
export function createJevAdapter(options: JevAdapterOptions): DecisionAdapter {
  return {
    providerId: 'jev',
    capabilities: JEV_CAPABILITIES,

    async decideMove(input: DecisionInput, context: DecisionContext): Promise<DecisionResult> {
      const model = resolveModel(context.model, JEV_MODELS, 'jev');

      try {
        const credential = resolveCredential('jev', context, {
          applicationApiKey: readString(options.env.TYPESAFE_API_KEY),
          apiKeyEnvVar: 'TYPESAFE_API_KEY',
        });

        const style = input.style ?? 'balanced';
        const criteria = buildJevCriteria(input.position, input.legalMoves);
        const optionCount = Object.keys(criteria).length;
        if (optionCount < 1 || optionCount > JEV_MAX_OPTIONS) {
          throw unusableCandidateSetError('jev', optionCount, JEV_MAX_OPTIONS);
        }

        const response = await postJson({
          provider: 'jev',
          url: JEV_ENDPOINT,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${credential.apiKey}`,
          },
          body: {
            model,
            state: buildStatePayload(input.position),
            questions: {
              [CHOICE_QUESTION_ID]: {
                type: 'choice',
                instructions: buildInstructions(input.position, style),
                criteria,
              },
            },
          },
          signal: context.signal,
          timeoutMs: context.timeoutMs,
          model,
          requestId: context.requestId,
          fetchImpl: options.fetchImpl,
        });

        const parsed = parseChoiceModelOutput(response.json, 'jev');
        const candidateIds = new Set(input.legalMoves.map((move) => move.id));
        const selectedId = selectCandidate(parsed.choice, candidateIds, 'jev');
        const probabilities = filterProbabilities(parsed.probabilities, candidateIds);

        const result: DecisionResult = {
          selectedId,
          ...(probabilities === undefined ? {} : { probabilities }),
          ...(parsed.confidence === undefined ? {} : { confidence: parsed.confidence }),
          provider: 'jev',
          model: parsed.model ?? model,
          latencyMs: response.latencyMs,
          ...(parsed.inputTokens === undefined ? {} : { inputTokens: parsed.inputTokens }),
        };

        logProviderEvent({
          provider: 'jev',
          outcome: 'success',
          model: result.model,
          requestId: context.requestId,
          latencyMs: result.latencyMs,
          status: response.status,
          ...(parsed.inputTokens === undefined ? {} : { inputTokens: parsed.inputTokens }),
          ...(parsed.outputTokens === undefined ? {} : { outputTokens: parsed.outputTokens }),
          selectedId: result.selectedId,
        });

        return result;
      } catch (error: unknown) {
        logProviderEvent({
          provider: 'jev',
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
