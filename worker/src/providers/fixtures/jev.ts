/**
 * TypeSafe Jev response fixtures.
 *
 * These are typed constants rather than JSON files so that a change to the
 * documented wire format breaks the build instead of silently invalidating a
 * test.
 */

/** The answer to the choice question. */
export interface JevAnswerFixture {
  readonly type: string;
  readonly choice: string;
  readonly confidence?: number;
  readonly probabilities?: Record<string, number>;
}

/** A System One response. */
export interface JevResponseFixture {
  readonly model: string;
  readonly answers: { readonly move: JevAnswerFixture };
  readonly usage?: { readonly input_tokens?: number; readonly output_tokens?: number };
}

/** A well-formed response that selects a candidate that was offered. */
export const JEV_VALID_RESPONSE: JevResponseFixture = {
  model: 'jev-1.13.0',
  answers: {
    move: {
      type: 'choice',
      choice: 'c7c5',
      confidence: 0.31,
      probabilities: { c7c5: 0.31, e7e5: 0.25, g8f6: 0.2 },
    },
  },
  usage: { input_tokens: 612, output_tokens: 0 },
};

/**
 * A well-formed response that selects a move which was never offered.
 *
 * The provider is entirely capable of returning this: the identifier is a
 * legal move in the position, but not one of the options in the question.
 */
export const JEV_UNOFFERED_CHOICE_RESPONSE: JevResponseFixture = {
  model: 'jev-1.13.0',
  answers: {
    move: {
      type: 'choice',
      choice: 'h7h5',
      confidence: 0.4,
      probabilities: { c7c5: 0.3, h7h5: 0.4 },
    },
  },
  usage: { input_tokens: 612, output_tokens: 0 },
};

/** A response whose `choice` is not a string: a schema violation. */
export const JEV_MALFORMED_RESPONSE = {
  model: 'jev-1.13.0',
  answers: {
    move: {
      type: 'choice',
      choice: 42,
      confidence: 0.31,
    },
  },
  usage: { input_tokens: 612, output_tokens: 0 },
};

/** A response with no answer for the question at all. */
export const JEV_MISSING_ANSWER_RESPONSE = {
  model: 'jev-1.13.0',
  answers: {
    other: { type: 'choice', choice: 'c7c5' },
  },
};

/** A body that is not JSON at all. */
export const JEV_MALFORMED_JSON_BODY = '{"model": "jev-1.13.0", "answers": {';

/** A response with no distribution: the adapter must degrade gracefully. */
export const JEV_NO_DISTRIBUTION_RESPONSE: JevResponseFixture = {
  model: 'jev-1.13.0',
  answers: {
    move: {
      type: 'choice',
      choice: 'g8f6',
    },
  },
  usage: { input_tokens: 480, output_tokens: 0 },
};
