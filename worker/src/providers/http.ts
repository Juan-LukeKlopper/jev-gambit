/**
 * The shared outbound HTTP layer for every provider adapter.
 *
 * Responsibilities, and nothing else:
 *
 *  - perform exactly one POST with a JSON body;
 *  - combine the caller's abort signal with a hard timeout, so a call can
 *    never outlive the budget the server gave it;
 *  - translate transport-level failures into typed {@link ProviderError}s;
 *  - parse the response body as JSON, or fail closed;
 *  - measure latency.
 *
 * The layer never logs. It never reads a credential for logging purposes and
 * it never puts a request body or a response body into an error message.
 * Telemetry is emitted by the adapters, which know what is safe to record.
 */

import type { ProviderId } from '@jevs-gambit/contracts';
import { providerError } from './errors.js';

/** The subset of `RequestInit` the provider layer uses. */
export interface ProviderRequestInit {
  readonly method: 'POST';
  readonly headers: Record<string, string>;
  readonly body: string;
  readonly signal: AbortSignal;
}

/** The subset of `Response` the provider layer reads. */
export interface ProviderResponseLike {
  readonly ok: boolean;
  readonly status: number;
  text(): Promise<string>;
}

/** A `fetch` implementation the adapters can call. */
export type FetchLike = (input: string, init: ProviderRequestInit) => Promise<ProviderResponseLike>;

/** A single outbound provider request. */
export interface ProviderHttpRequest {
  readonly provider: ProviderId;
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
  /** The caller's signal; aborted when the client disconnects or the server cancels. */
  readonly signal: AbortSignal;
  /** Hard timeout for this call, in milliseconds. */
  readonly timeoutMs: number;
  readonly model: string;
  readonly requestId: string;
  /** Overrides the global `fetch`; used by tests. */
  readonly fetchImpl?: FetchLike | undefined;
}

/** The outcome of a successful (2xx) provider call. */
export interface ProviderHttpResponse {
  readonly status: number;
  /** The parsed JSON body. Shape is not trusted; the adapter validates it. */
  readonly json: unknown;
  readonly latencyMs: number;
}

/** Lower bound on a provider timeout. */
export const MIN_TIMEOUT_MS = 1;

/** Upper bound on a provider timeout; matches the `latencyMs` ceiling in the contracts. */
export const MAX_TIMEOUT_MS = 120_000;

/** The ambient `fetch`, adapted to the narrow signature the layer needs. */
export function defaultFetch(): FetchLike {
  return (input, init) => fetch(input, init);
}

interface Deadline {
  readonly signal: AbortSignal;
  readonly didTimeOut: () => boolean;
  readonly didCallerAbort: () => boolean;
  readonly dispose: () => void;
}

/**
 * Builds a signal that is aborted either when the caller's signal aborts or
 * when the timeout elapses — whichever happens first — and remembers which of
 * the two it was, so the failure can be mapped to the right error kind.
 */
function createDeadline(callerSignal: AbortSignal, timeoutMs: number): Deadline {
  const controller = new AbortController();
  let timedOut = false;
  let callerAborted = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onCallerAbort = (): void => {
    callerAborted = true;
    controller.abort();
  };

  if (callerSignal.aborted) {
    callerAborted = true;
    controller.abort();
  } else {
    callerSignal.addEventListener('abort', onCallerAbort);
  }

  return {
    signal: controller.signal,
    didTimeOut: () => timedOut,
    didCallerAbort: () => callerAborted,
    dispose: () => {
      clearTimeout(timer);
      callerSignal.removeEventListener('abort', onCallerAbort);
    },
  };
}

/** Clamps a requested timeout into the supported range. */
function clampTimeout(timeoutMs: number): number {
  if (!Number.isFinite(timeoutMs)) {
    return MAX_TIMEOUT_MS;
  }
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(timeoutMs)));
}

/**
 * Maps an HTTP status onto a typed provider error.
 *
 * The response body is deliberately *not* included: a provider error page may
 * echo the request, and the request carries the credential.
 */
function statusError(provider: ProviderId, status: number) {
  if (status === 401 || status === 403) {
    return providerError(
      'authentication',
      provider,
      `provider rejected the credential (HTTP ${status})`,
    );
  }
  if (status === 429) {
    return providerError('rate-limited', provider, `provider rate limit reached (HTTP ${status})`, {
      retryable: true,
    });
  }
  if (status >= 500) {
    return providerError('unavailable', provider, `provider is unavailable (HTTP ${status})`, {
      retryable: true,
    });
  }
  return providerError('unknown', provider, `provider rejected the request (HTTP ${status})`);
}

/** Maps a thrown transport failure onto a typed provider error. */
function transportError(
  provider: ProviderId,
  deadline: Deadline,
  timeoutMs: number,
  cause: unknown,
) {
  if (deadline.didTimeOut()) {
    return providerError('timeout', provider, `provider request timed out after ${timeoutMs}ms`, {
      cause,
    });
  }
  if (deadline.didCallerAbort()) {
    return providerError('timeout', provider, 'provider request was aborted by the caller', {
      cause,
    });
  }
  return providerError(
    'unavailable',
    provider,
    'provider request failed before a response was received',
    {
      retryable: true,
      cause,
    },
  );
}

/**
 * Performs one JSON POST and returns the parsed body.
 *
 * Throws a {@link ProviderError} for every failure mode; it never returns a
 * partially-parsed or guessed result.
 */
export async function postJson(request: ProviderHttpRequest): Promise<ProviderHttpResponse> {
  const startedAt = Date.now();
  const timeoutMs = clampTimeout(request.timeoutMs);

  if (request.signal.aborted) {
    throw providerError('timeout', request.provider, 'provider request was aborted by the caller');
  }

  const deadline = createDeadline(request.signal, timeoutMs);

  try {
    const doFetch = request.fetchImpl ?? defaultFetch();

    let response: ProviderResponseLike;
    try {
      response = await doFetch(request.url, {
        method: 'POST',
        headers: request.headers,
        body: JSON.stringify(request.body),
        signal: deadline.signal,
      });
    } catch (error: unknown) {
      throw transportError(request.provider, deadline, timeoutMs, error);
    }

    if (!response.ok) {
      throw statusError(request.provider, response.status);
    }

    let text: string;
    try {
      text = await response.text();
    } catch {
      throw providerError(
        'malformed-response',
        request.provider,
        'provider response body could not be read',
      );
    }

    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw providerError(
        'malformed-response',
        request.provider,
        'provider response was not valid JSON',
      );
    }

    return { status: response.status, json, latencyMs: Date.now() - startedAt };
  } finally {
    deadline.dispose();
  }
}
