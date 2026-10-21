/**
 * The one error type the API layer produces.
 *
 * Everything that can go wrong between the browser and the server — a
 * rejected move, a rate limit, a dead network, a response the client cannot
 * read — arrives at the interface as an `ApiError`, so the interface never
 * has to guess what happened.
 */

import type { ErrorCode } from '@jevs-gambit/contracts';

/** What kind of failure occurred. */
export type ApiErrorKind =
  /** The server answered with an error status and a structured error body. */
  | 'http'
  /** The request never reached the server. */
  | 'network'
  /** The request was still running when the client gave up. */
  | 'timeout'
  /** The server answered, but not with something this client understands. */
  | 'invalid-response';

/** Extra detail carried by an {@link ApiError}. */
export interface ApiErrorOptions {
  readonly code?: ErrorCode | null;
  readonly status?: number | null;
  readonly requestId?: string | null;
  readonly retryable?: boolean;
  readonly cause?: unknown;
}

/** A failure the interface can render. */
export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  /** The server's structured error code, when it sent one. */
  readonly code: ErrorCode | null;
  /** The HTTP status, when there was one. */
  readonly status: number | null;
  /** The server's request identifier, when it sent one. */
  readonly requestId: string | null;
  /** Whether trying the same request again could plausibly succeed. */
  readonly retryable: boolean;

  constructor(kind: ApiErrorKind, message: string, options: ApiErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ApiError';
    this.kind = kind;
    this.code = options.code ?? null;
    this.status = options.status ?? null;
    this.requestId = options.requestId ?? null;
    this.retryable = options.retryable ?? (kind === 'network' || kind === 'timeout');
  }
}

/** Whether `value` is an {@link ApiError}. */
export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

/**
 * A sentence the interface can show for any failure.
 *
 * The request identifier is included when the server sent one: it is the one
 * piece of information that lets an operator find the failure in the logs.
 */
export function describeApiError(error: unknown): string {
  if (isApiError(error)) {
    const base = error.message;
    return error.requestId === null ? base : `${base} (request ${error.requestId})`;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return 'Something went wrong.';
}
