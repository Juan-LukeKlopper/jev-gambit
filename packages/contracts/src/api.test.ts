/**
 * The error vocabulary.
 *
 * The contract is the seam between the server and the browser: a body the
 * server produces must validate here, or the browser refuses to read it and
 * the player is left with a generic message. These tests pin the codes the
 * server is allowed to refuse with, and prove that each of them produces a
 * body `errorResponseSchema` accepts.
 */

import { describe, expect, it } from 'vitest';

import { CONTRACT_VERSION } from './chess.js';
import { ERROR_CODES, errorCodeSchema, errorResponseSchema } from './api.js';

/**
 * The codes the server refuses with on purpose.
 *
 * They are the ones an independent verification pass found missing from the
 * schema: the browser could not parse them, so the player lost the
 * guidance the server had written for them.
 */
const LIFECYCLE_CODES = ['turn-ambiguous', 'game-length-limit', 'branch-limit'] as const;

function errorBody(code: string, message = 'a message a player can read.') {
  return {
    contractVersion: CONTRACT_VERSION,
    error: { code, message, requestId: 'req-0001' },
  };
}

describe('errorCodeSchema', () => {
  it('lists exactly the codes the record names', () => {
    expect([...errorCodeSchema.options].sort()).toEqual(Object.keys(ERROR_CODES).sort());
  });

  it('accepts every code in the vocabulary', () => {
    for (const code of Object.keys(ERROR_CODES)) {
      expect(errorCodeSchema.safeParse(code).success).toBe(true);
    }
  });

  it('accepts the lifecycle refusals', () => {
    for (const code of LIFECYCLE_CODES) {
      expect(errorCodeSchema.safeParse(code).success).toBe(true);
    }
  });

  it('refuses a code that is not in the vocabulary', () => {
    expect(errorCodeSchema.safeParse('not-a-real-code').success).toBe(false);
  });
});

describe('errorResponseSchema', () => {
  it('accepts a body for each lifecycle refusal', () => {
    for (const code of LIFECYCLE_CODES) {
      const parsed = errorResponseSchema.safeParse(errorBody(code));
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.error.code).toBe(code);
      }
    }
  });

  it('accepts a body for every code in the vocabulary', () => {
    for (const code of Object.keys(ERROR_CODES)) {
      expect(errorResponseSchema.safeParse(errorBody(code)).success).toBe(true);
    }
  });

  it('still refuses a body carrying an unknown code', () => {
    expect(errorResponseSchema.safeParse(errorBody('not-a-real-code')).success).toBe(false);
  });
});
