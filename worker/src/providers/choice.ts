/**
 * The fixed-choice protocol shared by TypeSafe and Cloudflare.
 *
 * Both providers answer a `choice` question with the same shape:
 *
 * ```json
 * { "model": "...", "answers": { "move": { "type": "choice", "choice": "c7c5",
 *   "confidence": 0.31, "probabilities": { "c7c5": 0.31 } } }, "usage": { ... } }
 * ```
 *
 * Cloudflare wraps that payload in a REST envelope; TypeSafe does not. The
 * envelope is handled in `clef.ts`; everything below the envelope is handled
 * here, so the two adapters cannot drift apart.
 */

import { z } from 'zod';
import type { ProviderId } from '@jevs-gambit/contracts';
import { describeIssues, invalidSelectionError, malformedResponseError } from './errors.js';

/** The identifier of the single question every adapter asks. */
export const CHOICE_QUESTION_ID = 'move';

/** The answer to the choice question, as returned by TypeSafe and Cloudflare. */
export const choiceAnswerSchema = z.object({
  type: z.literal('choice'),
  choice: z.string().min(1),
  confidence: z.number().min(0).max(1).optional(),
  probabilities: z.record(z.string(), z.number().min(0).max(1)).optional(),
});

/** Token usage, as returned by TypeSafe and Cloudflare. */
export const choiceUsageSchema = z.object({
  input_tokens: z.number().int().min(0).optional(),
  output_tokens: z.number().int().min(0).optional(),
});

/** The model output below the Cloudflare envelope. */
export const choiceModelOutputSchema = z.object({
  model: z.string().min(1).max(128).optional(),
  answers: z.record(z.string(), z.unknown()),
  usage: choiceUsageSchema.optional(),
});

/** A validated choice answer, normalised but not yet checked against the candidates. */
export interface ParsedChoiceAnswer {
  readonly choice: string;
  readonly confidence: number | undefined;
  readonly probabilities: Record<string, number> | undefined;
  /** The exact model version that answered, which may differ from the requested alias. */
  readonly model: string | undefined;
  readonly inputTokens: number | undefined;
  readonly outputTokens: number | undefined;
}

/**
 * Validates a TypeSafe/Cloudflare model output.
 *
 * Throws a `malformed-response` {@link ProviderError} for anything that does
 * not match the documented shape. It never guesses a choice.
 */
export function parseChoiceModelOutput(body: unknown, provider: ProviderId): ParsedChoiceAnswer {
  const parsed = choiceModelOutputSchema.safeParse(body);
  if (!parsed.success) {
    throw malformedResponseError(
      provider,
      `unexpected model output (${describeIssues(parsed.error.issues)})`,
    );
  }

  const rawAnswer = parsed.data.answers[CHOICE_QUESTION_ID];
  if (rawAnswer === undefined) {
    throw malformedResponseError(provider, `no answer for question "${CHOICE_QUESTION_ID}"`);
  }

  const answer = choiceAnswerSchema.safeParse(rawAnswer);
  if (!answer.success) {
    throw malformedResponseError(
      provider,
      `invalid answer (${describeIssues(answer.error.issues)})`,
    );
  }

  return {
    choice: answer.data.choice,
    confidence: answer.data.confidence,
    probabilities: answer.data.probabilities,
    model: parsed.data.model,
    inputTokens: parsed.data.usage?.input_tokens,
    outputTokens: parsed.data.usage?.output_tokens,
  };
}

/**
 * Checks that the provider's choice is one of the candidates the server
 * offered, and returns it.
 *
 * This is the adapter's last line of defence. A provider that names a move
 * that was never offered is a failure, not an invitation to pick a different
 * move.
 */
export function selectCandidate(
  choice: string,
  candidateIds: ReadonlySet<string>,
  provider: ProviderId,
): string {
  if (!candidateIds.has(choice)) {
    throw invalidSelectionError(provider, choice, candidateIds.size);
  }
  return choice;
}

/**
 * Restricts a provider's distribution to the candidates that were offered.
 *
 * A provider may only speak about moves it was given; a probability attached
 * to an unknown identifier is discarded rather than surfaced to the client.
 * An empty result is reported as "no distribution" so the caller degrades
 * gracefully.
 */
export function filterProbabilities(
  probabilities: Record<string, number> | undefined,
  candidateIds: ReadonlySet<string>,
): Record<string, number> | undefined {
  if (probabilities === undefined) {
    return undefined;
  }

  const filtered: Record<string, number> = {};
  for (const [id, probability] of Object.entries(probabilities)) {
    if (candidateIds.has(id)) {
      filtered[id] = probability;
    }
  }

  return Object.keys(filtered).length > 0 ? filtered : undefined;
}
