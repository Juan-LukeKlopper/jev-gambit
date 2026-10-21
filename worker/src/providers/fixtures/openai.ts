/**
 * OpenAI Decisions response fixtures.
 *
 * The Decisions API returns `probabilities` as an *array* of
 * `{ value, probability }` pairs, where TypeSafe and Cloudflare return an
 * object keyed by option name.
 */

/** One probability entry. */
export interface OpenAiProbabilityFixture {
  readonly value: string;
  readonly probability: number;
}

/** One answer. */
export interface OpenAiAnswerFixture {
  readonly type: string;
  readonly name?: string;
  readonly choice?: unknown;
  readonly probabilities?: readonly OpenAiProbabilityFixture[];
  readonly confidence?: number;
}

/** A Decisions response. */
export interface OpenAiResponseFixture {
  readonly answers: readonly OpenAiAnswerFixture[];
  readonly model?: string;
  readonly usage?: { readonly input_tokens?: number; readonly prompt_tokens?: number };
}

/** A well-formed response that selects an offered candidate. */
export const OPENAI_VALID_RESPONSE: OpenAiResponseFixture = {
  answers: [
    {
      type: 'choice',
      name: 'move',
      choice: 'c7c5',
      probabilities: [
        { value: 'c7c5', probability: 0.31 },
        { value: 'e7e5', probability: 0.25 },
        { value: 'g8f6', probability: 0.2 },
      ],
      confidence: 0.31,
    },
  ],
  model: 'gpt-6-luna',
  usage: { input_tokens: 640 },
};

/** A well-formed response that selects a move which was never offered. */
export const OPENAI_UNOFFERED_CHOICE_RESPONSE: OpenAiResponseFixture = {
  answers: [
    {
      type: 'choice',
      name: 'move',
      choice: 'h7h5',
      probabilities: [
        { value: 'c7c5', probability: 0.3 },
        { value: 'h7h5', probability: 0.4 },
      ],
      confidence: 0.4,
    },
  ],
  model: 'gpt-6-luna',
};

/** A refusal: the model declined to answer. */
export const OPENAI_REFUSAL_RESPONSE: OpenAiResponseFixture = {
  answers: [{ type: 'refusal', name: 'move' }],
  model: 'gpt-6-luna',
};

/** A response whose `choice` is an object wrapper rather than a string. */
export const OPENAI_OBJECT_CHOICE_RESPONSE: OpenAiResponseFixture = {
  answers: [
    {
      type: 'choice',
      name: 'move',
      choice: { value: 'c7c5' },
      confidence: 0.31,
    },
  ],
  model: 'gpt-6-luna',
};

/** A response with no answer for the question. */
export const OPENAI_MISSING_ANSWER_RESPONSE: OpenAiResponseFixture = {
  answers: [{ type: 'choice', name: 'something-else', choice: 'c7c5' }],
  model: 'gpt-6-luna',
};

/** A response whose probability is outside the unit interval. */
export const OPENAI_INVALID_PROBABILITY_RESPONSE: OpenAiResponseFixture = {
  answers: [
    {
      type: 'choice',
      name: 'move',
      choice: 'c7c5',
      probabilities: [{ value: 'c7c5', probability: 1.4 }],
      confidence: 0.31,
    },
  ],
  model: 'gpt-6-luna',
};

/** A body that is not JSON at all. */
export const OPENAI_MALFORMED_JSON_BODY = '{"answers": [';
