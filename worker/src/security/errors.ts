/**
 * Structured, non-secret error responses.
 *
 * Error bodies carry a stable machine-readable code and a message that is
 * safe to show to a user. They never carry a stack trace, a provider
 * response body, a credential, or anything else that might leak internals.
 */

import { CONTRACT_VERSION, type ErrorCode, type ErrorResponse } from '@jevs-gambit/contracts';

/** The HTTP status that corresponds to each error code. */
const STATUS_BY_CODE: Record<ErrorCode, number> = {
  'bad-request': 400,
  unauthorized: 401,
  forbidden: 403,
  'not-found': 404,
  conflict: 409,
  'payload-too-large': 413,
  'unsupported-media-type': 415,
  'rate-limited': 429,
  'provider-error': 502,
  'provider-timeout': 504,
  'provider-unavailable': 503,
  'provider-not-configured': 503,
  'illegal-move': 422,
  'game-over': 409,
  'invalid-provider-selection': 502,
  'turn-ambiguous': 409,
  'game-length-limit': 409,
  'branch-limit': 409,
  'internal-error': 500,
};

/** Build an error response body. */
export function errorBody(code: ErrorCode, message: string, requestId: string): ErrorResponse {
  return {
    contractVersion: CONTRACT_VERSION,
    error: { code, message, requestId },
  };
}

/** Build an error `Response` with the right status and security headers. */
export function errorResponse(
  code: ErrorCode,
  message: string,
  requestId: string,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(errorBody(code, message, requestId)), {
    status: STATUS_BY_CODE[code],
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

/** The status code for an error code. */
export function statusForCode(code: ErrorCode): number {
  return STATUS_BY_CODE[code];
}
