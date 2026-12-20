/**
 * The mapping from internal failures to the contract's error vocabulary.
 *
 * Two rules are enforced here:
 *
 *  1. A provider failure is **mapped**, never leaked. The message a user
 *     sees is chosen from a fixed table. The provider's own message is never
 *     sent to the client, because a provider is free to echo the request -
 *     and the request carries the credential - in its error text.
 *  2. An unexpected exception is an **internal error**. The detail goes to
 *     the log; the client gets a generic message.
 */

import { ProviderError, type ErrorCode, type ProviderErrorKind } from '@jevs-gambit/contracts';

import { errorBody, statusForCode } from '../security/index.js';
import { GameError } from '../game/errors.js';
import { logEvent } from './log.js';

/** The message shown for each error code. Safe to show to a user. */
export const SAFE_MESSAGES: Readonly<Record<ErrorCode, string>> = {
  'bad-request': 'The request was not understood.',
  unauthorized: 'The session token is missing, expired or invalid.',
  forbidden: 'This request was refused.',
  'not-found': 'No such game or branch.',
  conflict: 'That request conflicts with the current state of the game.',
  'payload-too-large': 'The request body is too large.',
  'unsupported-media-type': 'The request body must be JSON.',
  'rate-limited': 'Too many requests. Try again shortly.',
  'provider-error': 'The model provider returned an answer that could not be used.',
  'provider-timeout': 'The model provider did not answer in time.',
  'provider-unavailable': 'The model provider is unavailable.',
  'provider-not-configured': 'That model provider is not configured for this deployment.',
  'illegal-move': 'That move is not legal in this position.',
  'game-over': 'The game is already over.',
  'invalid-provider-selection': 'The model chose a move that is not legal here.',
  'turn-ambiguous':
    'The model may or may not have answered this turn. The server did not retry it automatically, because the call may already have been billed.',
  'game-length-limit': 'This line has reached the maximum game length.',
  'branch-limit': 'This game already has the maximum number of branches.',
  'internal-error': 'Something went wrong. Please try again.',
};

/** Maps a provider failure onto a contract error code. */
export function providerErrorCode(kind: ProviderErrorKind): ErrorCode {
  switch (kind) {
    case 'authentication':
      return 'forbidden';
    case 'rate-limited':
      return 'rate-limited';
    case 'timeout':
      return 'provider-timeout';
    case 'unavailable':
      return 'provider-unavailable';
    case 'not-configured':
      return 'provider-not-configured';
    case 'malformed-response':
      return 'provider-error';
    case 'invalid-selection':
      return 'invalid-provider-selection';
    case 'unknown':
      return 'provider-error';
  }
}

/** Builds an error response with the contract's body shape. */
export function jsonError(
  code: ErrorCode,
  message: string,
  requestId: string,
  status?: number,
): Response {
  return new Response(JSON.stringify(errorBody(code, message, requestId)), {
    status: status ?? statusForCode(code),
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

/** Builds a JSON response from a value. */
export function jsonResponse(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

/**
 * Maps any thrown value onto an error response.
 *
 * The detail of an unexpected exception is logged, never returned.
 */
export function errorResponseFor(error: unknown, requestId: string): Response {
  if (error instanceof GameError) {
    logEvent({
      event: 'error',
      requestId,
      errorCode: error.code,
      ...(error.detail === undefined ? {} : { detail: error.detail }),
    });
    return jsonError(error.code, error.message, requestId, error.status);
  }

  if (error instanceof ProviderError) {
    const code = providerErrorCode(error.kind);
    logEvent({
      event: 'error',
      requestId,
      errorCode: code,
      provider: error.provider,
      outcome: 'provider_error',
    });
    return jsonError(code, SAFE_MESSAGES[code], requestId);
  }

  logEvent({
    event: 'error',
    requestId,
    errorCode: 'internal-error',
    detail: error instanceof Error ? error.name : 'unknown',
  });
  return jsonError('internal-error', SAFE_MESSAGES['internal-error'], requestId);
}
