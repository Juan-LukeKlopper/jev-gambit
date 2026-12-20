/**
 * OpenAI Decisions adapter.
 *
 * Wire contract (verified against the provider's live documentation on
 * 2026-10-21):
 *
 *   POST https://api.openai.com/v1/decisions
 *   Authorization: Bearer <OPENAI_API_KEY>
 *
 *   { "model": "gpt-6-luna",
 *     "input": "...text...",
 *     "questions": [ { "type": "choice", "name": "move", "instructions": "...",
 *                      "choices": [ { "value": "c7c5", "description": "..." } ] } ] }
 *
 * The response is:
 *
 *   { "answers": [ { "type": "choice", "name": "move", "choice": "c7c5",
 *                    "probabilities": [ { "value": "c7c5", "probability": 0.95 } ],
 *                    "confidence": 0.93 } ] }
 *
 * Three differences from TypeSafe and Cloudflare matter here:
 *
 *  - the questions are an *array*, not a map;
 *  - `probabilities` is an *array* of `{ value, probability }` pairs, not an
 *    object keyed by option name;
 *  - an answer may be a `refusal`, which is a typed failure and never a move.
 */

import type {
  DecisionAdapter,
  DecisionContext,
  DecisionInput,
  DecisionResult,
  ProviderCapabilities,
} from '@jevs-gambit/contracts';
import { z } from 'zod';
import { readString, type WorkerEnv } from '../env.js';
import { resolveCredential } from './credentials.js';
import {
  describeIssues,
  invalidSelectionError,
  isProviderError,
  malformedResponseError,
  providerError,
} from './errors.js';
import { postJson, type FetchLike } from './http.js';
import { logProviderEvent } from './log.js';
import { OPENAI_MODELS, resolveModel } from './models.js';
import { buildChoices, buildInstructions, renderStateText } from './state.js';

/** The Decisions endpoint. */
export const OPENAI_ENDPOINT = 'https://api.openai.com/v1/decisions';

/** The identifier of the single question this adapter asks. */
export const OPENAI_QUESTION_NAME = 'move';

/** Options for {@link createOpenAiAdapter}. */
export interface OpenAiAdapterOptions {
  readonly env: WorkerEnv;
  /** Overrides the global `fetch`; used by tests. */
  readonly fetchImpl?: FetchLike | undefined;
}

/** The adapter's static capabilities. */
export const OPENAI_CAPABILITIES: ProviderCapabilities = {
  id: 'openai',
  label: 'OpenAI Decisions',
  supportsProbabilities: true,
  supportsByok: true,
  requiresAccountId: false,
  models: OPENAI_MODELS,
  billable: true,
};

/** One probability entry, as returned by the Decisions API. */
const openAiProbabilitySchema = z.object({
  value: z.string().min(1),
  probability: z.number().min(0).max(1),
});

/** One answer, as returned by the Decisions API. */
const openAiAnswerSchema = z.object({
  type: z.string().min(1),
  name: z.string().min(1).optional(),
  choice: z.unknown().optional(),
  probabilities: z.array(openAiProbabilitySchema).optional(),
  confidence: z.number().min(0).max(1).optional(),
});

/** The Decisions API response. */
const openAiResponseSchema = z.object({
  model: z.string().min(1).max(128).optional(),
  answers: z.array(openAiAnswerSchema).min(1),
  usage: z
    .object({
      input_tokens: z.number().int().min(0).optional(),
      prompt_tokens: z.number().int().min(0).optional(),
    })
    .optional(),
});

/**
 * Normalises the Decisions `probabilities` array into the record shape the
 * contracts use.
 *
 * Only candidates that were actually offered are kept, and the first entry
 * for a given value wins, so the result is deterministic.
 */
export function normaliseProbabilities(
  entries: readonly { value: string; probability: number }[] | undefined,
  candidateIds: ReadonlySet<string>,
): Record<string, number> | undefined {
  if (entries === undefined) {
    return undefined;
  }

  const probabilities: Record<string, number> = {};
  for (const entry of entries) {
    if (candidateIds.has(entry.value) && probabilities[entry.value] === undefined) {
      probabilities[entry.value] = entry.probability;
    }
  }

  return Object.keys(probabilities).length > 0 ? probabilities : undefined;
}

/** Creates the OpenAI Decisions decision adapter. */
export function createOpenAiAdapter(options: OpenAiAdapterOptions): DecisionAdapter {
  return {
    providerId: 'openai',
    capabilities: OPENAI_CAPABILITIES,

    async decideMove(input: DecisionInput, context: DecisionContext): Promise<DecisionResult> {
      const model = resolveModel(context.model, OPENAI_MODELS, 'openai');

      try {
        const credential = resolveCredential('openai', context, {
          applicationApiKey: readString(options.env.OPENAI_API_KEY),
          apiKeyEnvVar: 'OPENAI_API_KEY',
        });

        const response = await postJson({
          provider: 'openai',
          url: OPENAI_ENDPOINT,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${credential.apiKey}`,
          },
          body: {
            model,
            input: renderStateText(input.position),
            questions: [
              {
                type: 'choice',
                name: OPENAI_QUESTION_NAME,
                instructions: buildInstructions(input.position, input.style ?? 'balanced'),
                choices: buildChoices(input.legalMoves),
              },
            ],
          },
          signal: context.signal,
          timeoutMs: context.timeoutMs,
          model,
          requestId: context.requestId,
          fetchImpl: options.fetchImpl,
        });

        const parsed = openAiResponseSchema.safeParse(response.json);
        if (!parsed.success) {
          throw malformedResponseError(
            'openai',
            `unexpected response (${describeIssues(parsed.error.issues)})`,
          );
        }

        const answer = parsed.data.answers.find((entry) => entry.name === OPENAI_QUESTION_NAME);
        if (answer === undefined) {
          throw malformedResponseError(
            'openai',
            `no answer for question "${OPENAI_QUESTION_NAME}"`,
          );
        }

        if (answer.type === 'refusal') {
          throw providerError(
            'unknown',
            'openai',
            'provider refused to answer the decision question',
          );
        }

        if (answer.type !== 'choice') {
          throw malformedResponseError('openai', `unexpected answer type "${answer.type}"`);
        }

        if (typeof answer.choice !== 'string' || answer.choice === '') {
          throw malformedResponseError('openai', 'answer did not contain a plain string choice');
        }

        const candidateIds = new Set(input.legalMoves.map((move) => move.id));
        if (!candidateIds.has(answer.choice)) {
          throw invalidSelectionError('openai', answer.choice, candidateIds.size);
        }

        const probabilities = normaliseProbabilities(answer.probabilities, candidateIds);
        const inputTokens = parsed.data.usage?.input_tokens ?? parsed.data.usage?.prompt_tokens;

        const result: DecisionResult = {
          selectedId: answer.choice,
          ...(probabilities === undefined ? {} : { probabilities }),
          ...(answer.confidence === undefined ? {} : { confidence: answer.confidence }),
          provider: 'openai',
          model: parsed.data.model ?? model,
          latencyMs: response.latencyMs,
          ...(inputTokens === undefined ? {} : { inputTokens }),
        };

        logProviderEvent({
          provider: 'openai',
          outcome: 'success',
          model: result.model,
          requestId: context.requestId,
          latencyMs: result.latencyMs,
          status: response.status,
          ...(result.inputTokens === undefined ? {} : { inputTokens: result.inputTokens }),
          selectedId: result.selectedId,
        });

        return result;
      } catch (error: unknown) {
        logProviderEvent({
          provider: 'openai',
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
