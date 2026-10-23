/**
 * The structured error responses.
 *
 * An error body is the only thing a client sees when a request fails, so it
 * has to carry a stable machine-readable code and nothing else: no stack
 * trace, no internal detail, nothing a provider or a credential could have
 * leaked into it.
 */

import { CONTRACT_VERSION, errorResponseSchema, type ErrorCode } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import { errorBody, errorResponse, statusForCode } from '../errors.js';

/** Every error code the contract defines, with the status it must carry. */
const STATUSES: readonly (readonly [ErrorCode, number])[] = [
  ['bad-request', 400],
  ['unauthorized', 401],
  ['forbidden', 403],
  ['not-found', 404],
  ['conflict', 409],
  ['payload-too-large', 413],
  ['unsupported-media-type', 415],
  ['rate-limited', 429],
  ['provider-error', 502],
  ['provider-timeout', 504],
  ['provider-unavailable', 503],
  ['provider-not-configured', 503],
  ['illegal-move', 422],
  ['game-over', 409],
  ['invalid-provider-selection', 502],
  ['turn-ambiguous', 409],
  ['game-length-limit', 409],
  ['branch-limit', 409],
  ['internal-error', 500],
];

describe('the error body', () => {
  it('carries the code, the message and the request id', () => {
    const body = errorBody('not-found', 'No such game.', 'req-0001');

    expect(body).toEqual({
      contractVersion: CONTRACT_VERSION,
      error: { code: 'not-found', message: 'No such game.', requestId: 'req-0001' },
    });
  });

  it('is a body the contract accepts', () => {
    const body = errorBody('bad-request', 'That is not a game id.', 'req-0002');

    expect(errorResponseSchema.safeParse(body).success).toBe(true);
  });
});

describe('the error response', () => {
  it('answers with the status the code names', async () => {
    const response = errorResponse('unauthorized', 'No session token.', 'req-0003');

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      contractVersion: CONTRACT_VERSION,
      error: { code: 'unauthorized', message: 'No session token.', requestId: 'req-0003' },
    });
  });

  it('is JSON and is never cached', () => {
    const response = errorResponse('conflict', 'The game is over.', 'req-0004');

    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('adds the extra headers it is given', () => {
    const response = errorResponse('bad-request', 'Nope.', 'req-0005', {
      'x-request-id': 'req-0005',
    });

    expect(response.headers.get('x-request-id')).toBe('req-0005');
    // The security headers survive the merge.
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('never carries a stack trace or any internal detail', async () => {
    const response = errorResponse('internal-error', 'Something went wrong.', 'req-0006');
    const text = await response.text();

    expect(text).not.toContain('at ');
    expect(text).not.toContain('Error:');
    expect(text).not.toContain('.ts:');
  });
});

describe('statusForCode', () => {
  it('maps every error code to its status', () => {
    for (const [code, status] of STATUSES) {
      expect(statusForCode(code), code).toBe(status);
    }
  });

  it('is the status the response actually uses', () => {
    for (const [code, status] of STATUSES) {
      expect(errorResponse(code, 'message', 'req').status, code).toBe(status);
    }
  });
});
