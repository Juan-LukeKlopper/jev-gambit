/**
 * Cloudflare Clef adapter.
 *
 * Wire contract (verified against the provider's live documentation on
 * 2026-10-21):
 *
 *   POST https://api.cloudflare.com/client/v4/accounts/{accountId}/ai/run/@cf/cloudflare/clef-flash
 *   Authorization: Bearer <CLOUDFLARE_API_TOKEN>
 *
 *   { "model": "clef-flash", "state": { ... },
 *     "questions": { "move": { "type": "choice", "instructions": "...",
 *                                "criteria": { "<move id>": "<description>" } } } }
 *
 * The request body is deliberately the same shape TypeSafe uses. The
 * *response* is not: the Cloudflare REST API wraps the model output in an
 * envelope.
 *
 *   { "success": true,
 *     "result": { "model": "clef-flash", "answers": { ... }, "usage": { ... } } }
 *
 * Two envelope shapes are therefore handled: the wrapped one above, and a
 * bare model output with no envelope at all. `success: false` is surfaced as
 * a typed provider error.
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
import {
  CHOICE_QUESTION_ID,
  filterProbabilities,
  parseChoiceModelOutput,
  selectCandidate,
} from './choice.js';
import { resolveCredential } from './credentials.js';
import { isProviderError, providerError, unusableCandidateSetError } from './errors.js';
import { postJson, type FetchLike } from './http.js';
import { logProviderEvent } from './log.js';
import { CLEF_MODELS, resolveModel } from './models.js';
import { buildCriteria, buildInstructions, buildStatePayload } from './state.js';

/** The Cloudflare REST base URL for the Workers AI REST endpoint. */
export const CLEF_API_BASE = 'https://api.cloudflare.com/client/v4';

/** The documented maximum number of options in a choice question. */
export const CLEF_MAX_OPTIONS = 255;

/**
 * Cloudflare API error codes that mean "the credential or the account is
 * wrong", as opposed to "the request could not be served".
 */
const CLOUDFLARE_AUTH_ERROR_CODES = new Set([10000, 10001, 11000]);

/** Options for {@link createClefAdapter}. */
export interface ClefAdapterOptions {
  readonly env: WorkerEnv;
  /** Overrides the global `fetch`; used by tests. */
  readonly fetchImpl?: FetchLike | undefined;
}

/** The adapter's static capabilities. */
export const CLEF_CAPABILITIES: ProviderCapabilities = {
  id: 'clef',
  label: 'Clef (Cloudflare)',
  supportsProbabilities: true,
  supportsByok: true,
  requiresAccountId: true,
  models: CLEF_MODELS,
  billable: true,
};

/** The Cloudflare REST envelope around the model output. */
const clefEnvelopeSchema = z.object({
  success: z.boolean().optional(),
  result: z.unknown().optional(),
  errors: z.array(z.unknown()).optional(),
});

/** Builds the account-scoped Workers AI URL for a model. */
export function buildClefUrl(accountId: string, model: string): string {
  return `${CLEF_API_BASE}/accounts/${encodeURIComponent(accountId)}/ai/run/@cf/cloudflare/${model}`;
}

/** Extracts the numeric error codes from a Cloudflare error envelope. */
function errorCodes(errors: readonly unknown[]): number[] {
  const codes: number[] = [];
  for (const entry of errors) {
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }
    const code = (entry as { code?: unknown }).code;
    if (typeof code === 'number') {
      codes.push(code);
    }
  }
  return codes;
}

/**
 * Turns a `success: false` envelope into a typed provider error.
 *
 * Only the numeric error codes are reported. Cloudflare's error `message`
 * strings are not copied into the error, because a provider message may echo
 * the request that carried the credential.
 */
function envelopeError(codes: readonly number[]): ReturnType<typeof providerError> {
  if (codes.some((code) => CLOUDFLARE_AUTH_ERROR_CODES.has(code))) {
    return providerError(
      'authentication',
      'clef',
      'provider rejected the credential or the account identifier',
    );
  }
  const suffix = codes.length > 0 ? ` (codes ${codes.join(', ')})` : '';
  return providerError('unavailable', 'clef', `provider returned an error envelope${suffix}`);
}

/** Creates the Cloudflare Clef decision adapter. */
export function createClefAdapter(options: ClefAdapterOptions): DecisionAdapter {
  return {
    providerId: 'clef',
    capabilities: CLEF_CAPABILITIES,

    async decideMove(input: DecisionInput, context: DecisionContext): Promise<DecisionResult> {
      const model = resolveModel(context.model, CLEF_MODELS, 'clef');

      try {
        const credential = resolveCredential('clef', context, {
          applicationApiKey: readString(options.env.CLOUDFLARE_API_TOKEN),
          applicationAccountId: readString(options.env.CLOUDFLARE_ACCOUNT_ID),
          apiKeyEnvVar: 'CLOUDFLARE_API_TOKEN',
          accountIdEnvVar: 'CLOUDFLARE_ACCOUNT_ID',
        });

        if (credential.accountId === undefined) {
          // `resolveCredential` already reports the missing account id for the
          // application credential; this covers a visitor credential that
          // supplies a token but no account.
          throw providerError(
            'not-configured',
            'clef',
            'provider is not configured: an account id is required',
          );
        }

        const criteria = buildCriteria(input.legalMoves);
        const optionCount = Object.keys(criteria).length;
        if (optionCount < 1 || optionCount > CLEF_MAX_OPTIONS) {
          throw unusableCandidateSetError('clef', optionCount, CLEF_MAX_OPTIONS);
        }

        const response = await postJson({
          provider: 'clef',
          url: buildClefUrl(credential.accountId, model),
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
                instructions: buildInstructions(input.position, input.style ?? 'balanced'),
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

        const envelope = clefEnvelopeSchema.safeParse(response.json);
        if (!envelope.success) {
          throw providerError(
            'malformed-response',
            'clef',
            'provider response was not a recognised envelope',
          );
        }

        if (envelope.data.success === false) {
          throw envelopeError(
            envelope.data.errors === undefined ? [] : errorCodes(envelope.data.errors),
          );
        }

        const payload = envelope.data.result === undefined ? response.json : envelope.data.result;
        const parsed = parseChoiceModelOutput(payload, 'clef');
        const candidateIds = new Set(input.legalMoves.map((move) => move.id));
        const selectedId = selectCandidate(parsed.choice, candidateIds, 'clef');
        const probabilities = filterProbabilities(parsed.probabilities, candidateIds);

        const result: DecisionResult = {
          selectedId,
          ...(probabilities === undefined ? {} : { probabilities }),
          ...(parsed.confidence === undefined ? {} : { confidence: parsed.confidence }),
          provider: 'clef',
          model: parsed.model ?? model,
          latencyMs: response.latencyMs,
          ...(parsed.inputTokens === undefined ? {} : { inputTokens: parsed.inputTokens }),
        };

        logProviderEvent({
          provider: 'clef',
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
          provider: 'clef',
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
