/**
 * Cloudflare Clef response fixtures.
 *
 * Clef's request body matches TypeSafe's, but the REST endpoint wraps the
 * model output in an envelope.
 */

/** The answer to the choice question. */
export interface ClefAnswerFixture {
  readonly type: string;
  readonly choice: string;
  readonly confidence?: number;
  readonly probabilities?: Record<string, number>;
}

/** The model output inside the envelope. */
export interface ClefModelOutputFixture {
  readonly model: string;
  readonly answers: { readonly move: ClefAnswerFixture };
  readonly usage?: { readonly input_tokens?: number; readonly output_tokens?: number };
}

/** A well-formed, wrapped response that selects an offered candidate. */
export const CLEF_VALID_RESPONSE = {
  success: true,
  result: {
    model: 'clef-flash',
    answers: {
      move: {
        type: 'choice',
        choice: 'c7c5',
        confidence: 0.31,
        probabilities: { c7c5: 0.31, e7e5: 0.25, g8f6: 0.2 },
      },
    },
    usage: { input_tokens: 480, output_tokens: 0 },
  } satisfies ClefModelOutputFixture,
};

/** The same model output without the REST envelope. */
export const CLEF_BARE_RESPONSE = {
  model: 'clef-flash',
  answers: {
    move: {
      type: 'choice',
      choice: 'c7c5',
      confidence: 0.31,
      probabilities: { c7c5: 0.31, e7e5: 0.25, g8f6: 0.2 },
    },
  },
  usage: { input_tokens: 480, output_tokens: 0 },
} satisfies ClefModelOutputFixture;

/** A well-formed response that selects a move which was never offered. */
export const CLEF_UNOFFERED_CHOICE_RESPONSE = {
  success: true,
  result: {
    model: 'clef-flash',
    answers: {
      move: {
        type: 'choice',
        choice: 'h7h5',
        confidence: 0.4,
        probabilities: { c7c5: 0.3, h7h5: 0.4 },
      },
    },
    usage: { input_tokens: 480, output_tokens: 0 },
  },
};

/**
 * An error envelope whose code means "the credential or the account is
 * wrong" (Cloudflare error code 10000).
 */
export const CLEF_AUTH_ERROR_RESPONSE = {
  success: false,
  errors: [{ code: 10000, message: 'Authentication error' }],
};

/** An error envelope with a non-authentication code. */
export const CLEF_ERROR_RESPONSE = {
  success: false,
  errors: [{ code: 7000, message: 'Could not route to the requested model' }],
};

/** A response whose `choice` is not a string: a schema violation. */
export const CLEF_MALFORMED_RESPONSE = {
  success: true,
  result: {
    model: 'clef-flash',
    answers: {
      move: {
        type: 'choice',
        choice: { value: 'c7c5' },
      },
    },
  },
};

/** A body that is not JSON at all. */
export const CLEF_MALFORMED_JSON_BODY = '{"success": true, "result": {';
