/**
 * The refusals the server makes on purpose.
 *
 * `turn-ambiguous`, `game-length-limit` and `branch-limit` are codes the
 * worker produces but the contract did not list, so the body failed
 * `errorResponseSchema` and the browser threw the server's answer away.
 * These tests take the refusals the worker actually builds, turn them into
 * the response the worker actually sends, and check that the contract
 * accepts the result.
 */

import { ERROR_CODES, errorResponseSchema, type ErrorCode } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import {
  branchLimitError,
  gameLengthLimitError,
  turnAmbiguousError,
  type GameError,
} from '../../game/errors.js';
import { errorResponseFor, SAFE_MESSAGES } from '../errors.js';
import { statusForCode } from '../../security/index.js';

const REFUSALS: readonly (readonly [ErrorCode, () => GameError, string])[] = [
  [
    'turn-ambiguous',
    () => turnAmbiguousError('the provider call may have been billed'),
    'the provider call may have been billed',
  ],
  [
    'game-length-limit',
    () => gameLengthLimitError('the branch holds 400 plies'),
    'the branch holds 400 plies',
  ],
  [
    'branch-limit',
    () => branchLimitError('the game already holds 8 branches'),
    'the game already holds 8 branches',
  ],
];

describe('the lifecycle refusals', () => {
  for (const [code, build, detail] of REFUSALS) {
    it(`answers ${code} with a body the contract accepts`, async () => {
      const response = errorResponseFor(build(), 'req-0007');

      expect(response.status).toBe(409);

      const body = await response.text();
      const parsed = errorResponseSchema.safeParse(JSON.parse(body) as unknown);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.error.code).toBe(code);
        expect(parsed.data.error.requestId).toBe('req-0007');
      }
      // The server-side detail stays on the server.
      expect(body).not.toContain(detail);
    });

    it(`gives ${code} a status in the status table`, () => {
      expect(statusForCode(code)).toBe(409);
    });
  }
});

describe('the error tables', () => {
  it('cover every code in the contract', () => {
    expect(Object.keys(SAFE_MESSAGES).sort()).toEqual(Object.keys(ERROR_CODES).sort());
  });
});
