/**
 * The shared outbound HTTP layer for every provider adapter.
 *
 * Responsibilities, and nothing else:
 *
 *  - perform exactly one POST with a JSON body;
 *  - combine the caller's abort signal with a hard timeout, so a call can
 *    never outlive the budget the server gave it;
 *  - translate transport-level failures into typed {@link ProviderError}s;
 *  - bound the size of the response body, so that a hostile or broken
 *    provider cannot make the worker allocate an arbitrary amount of memory
 *    per call;
 *  - parse the response body as JSON, or fail closed;
 *  - measure latency.
 *
 * The layer never logs. It never reads a credential for logging purposes and
 * it never puts a request body or a response body into an error message.
 * Telemetry is emitted by the adapters, which know what is safe to record.
 */

import type { ProviderError, ProviderId } from '@jevs-gambit/contracts';
import { isProviderError, providerError } from './errors.js';

/** The subset of `RequestInit` the provider layer uses. */
export interface ProviderRequestInit {
  readonly method: 'POST';
  readonly headers: Record<string, string>;
  readonly body: string;
  readonly signal: AbortSignal;
}

/** The subset of `Headers` the provider layer reads. */
export interface ProviderHeadersLike {
  get(name: string): string | null;
}

/** The subset of a stream reader the provider layer uses. */
export interface ProviderBodyReaderLike {
  read(): Promise<{
    readonly done: boolean;
    readonly value?: Uint8Array | string | undefined;
  }>;
  cancel(reason?: unknown): Promise<void>;
  releaseLock(): void;
}

/** The subset of a response body stream the provider layer reads. */
export interface ProviderBodyLike {
  getReader(): ProviderBodyReaderLike;
  cancel(reason?: unknown): Promise<void>;
}

/** The subset of `Response` the provider layer reads. */
export interface ProviderResponseLike {
  readonly ok: boolean;
  readonly status: number;
  text(): Promise<string>;
  /**
   * The response headers, when the response exposes them.
   *
   * The declared `content-length` is checked *before* any body byte is
   * read, so a response that announces an oversized body is refused without
   * being downloaded at all.
   */
  readonly headers?: ProviderHeadersLike | undefined;
  /**
   * The response body, as a stream.
   *
   * `null` means "this response has no body". `undefined` means the response
   * does not expose a stream at all, which a real `fetch` response never
   * does; it is the compatibility path for a stub. The body is read as a
   * stream so that the layer can stop at {@link MAX_RESPONSE_BYTES} instead
   * of buffering an arbitrary amount of memory first.
   */
  readonly body?: ProviderBodyLike | null | undefined;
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
  /**
   * Overrides the maximum number of bytes read from the response body.
   *
   * Defaults to {@link MAX_RESPONSE_BYTES}; clamped into
   * `[1, MAX_RESPONSE_BYTES_LIMIT]`, so that a configuration mistake can
   * never remove the bound.
   */
  readonly maxResponseBytes?: number | undefined;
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

/**
 * The maximum number of bytes read from a provider response body.
 *
 * The inbound path is already bounded - `MAX_REQUEST_BYTES` (16 KiB) in the
 * contracts - so this is the matching bound for the outbound path. Without
 * it, a hostile provider, a malfunctioning one, or a man in the middle on a
 * misconfigured endpoint could make the worker hold an arbitrary amount of
 * memory per call, and the deployment runs many calls concurrently.
 *
 * **Why 1 MiB.** The legitimate payloads are orders of magnitude smaller.
 * The live Jev observations recorded in `.agent/STATE.md` are 485-942 input
 * tokens and 30-220 output tokens per decision, and the wire response is a
 * choice plus a probability map over at most 255 candidate moves
 * (`JEV_MAX_OPTIONS`): the largest such response is 3,362 bytes, and the
 * largest request the server itself builds for the same candidate set is
 * 10,498 bytes. Even a provider that echoed the whole request back would
 * stay far below the limit. 1 MiB therefore leaves a margin of **312×** over
 * the largest legitimate response and **100×** over the largest request the
 * server sends, while still being a hard bound: with the default ceilings of
 * 4 concurrent application calls and 8 concurrent BYOK calls, the worst case
 * is 12 MiB of buffered response body - not gigabytes.
 */
export const MAX_RESPONSE_BYTES = 1024 * 1024;

/**
 * The largest response size limit that may be configured.
 *
 * A configuration mistake must not be able to remove the bound altogether,
 * so a configured limit is clamped into `[1, MAX_RESPONSE_BYTES_LIMIT]`.
 */
export const MAX_RESPONSE_BYTES_LIMIT = 16 * 1024 * 1024;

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
 * when the timeout elapses - whichever happens first - and remembers which of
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

/** Clamps a configured response size limit into the supported range. */
function clampResponseBytes(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return MAX_RESPONSE_BYTES;
  }
  return Math.min(MAX_RESPONSE_BYTES_LIMIT, Math.max(1, Math.floor(value)));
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
 * The typed refusal for a response whose body is too large to accept.
 *
 * The message carries the limit and a fixed reason. It never carries a byte
 * of the body, the declared length, or anything else the provider chose, so
 * it cannot become a channel for provider-controlled content.
 */
function responseTooLargeError(
  provider: ProviderId,
  limit: number,
  reason: 'declared content-length' | 'streamed body' | 'unstreamed body',
): ProviderError {
  return providerError(
    'malformed-response',
    provider,
    `provider response body exceeded the ${limit}-byte limit (${reason})`,
  );
}

/**
 * Reads the declared `content-length`, when the response declares one.
 *
 * A missing, malformed or negative value is reported as "not declared": the
 * streaming bound is then the only thing standing between the worker and an
 * oversized body.
 */
function declaredContentLength(response: ProviderResponseLike): number | undefined {
  const headers = response.headers;
  if (headers === undefined) {
    return undefined;
  }
  const raw = headers.get('content-length');
  if (raw === null) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return undefined;
  }
  const declared = Number(trimmed);
  return Number.isSafeInteger(declared) ? declared : undefined;
}

/** The number of bytes a string occupies when encoded as UTF-8. */
function utf8Length(value: string): number {
  return new TextEncoder().encode(value).length;
}

/** Abandons a reader; the failure to do so changes nothing. */
async function cancelQuietly(reader: ProviderBodyReaderLike): Promise<void> {
  try {
    await reader.cancel('provider response body exceeded the size limit');
  } catch {
    // The stream is being abandoned either way.
  }
}

/** Releases a reader lock; the failure to do so changes nothing. */
function releaseQuietly(reader: ProviderBodyReaderLike): void {
  try {
    reader.releaseLock();
  } catch {
    // A reader whose stream already closed may refuse to release.
  }
}

/**
 * Discards a body that was refused before it was read.
 *
 * The connection is released rather than left half-read, so a hostile
 * provider cannot pin a socket by announcing a large body it never sends.
 */
async function discardBody(response: ProviderResponseLike): Promise<void> {
  const body = response.body;
  if (body === undefined || body === null) {
    return;
  }
  try {
    await body.cancel('provider response refused before it was read');
  } catch {
    // Best effort: the runtime reclaims the connection when the response is
    // collected.
  }
}

/**
 * Reads the response body as a stream, refusing to read more than `limit`
 * bytes.
 *
 * The body is never buffered whole before the check. The stream is read chunk
 * by chunk and the running total is compared with the limit as it grows, so
 * the memory the layer can use is bounded by the limit itself: a provider
 * that streams a gigabyte is abandoned after the first megabyte.
 *
 * A read that fails because the deadline fired is reported as a timeout
 * rather than as a malformed response, so that a provider which stalls
 * half-way through its body is not mistaken for one that answered badly.
 */
async function readBoundedText(
  response: ProviderResponseLike,
  limit: number,
  provider: ProviderId,
  deadline: Deadline,
  timeoutMs: number,
): Promise<string> {
  const body = response.body;

  if (body === undefined) {
    // A response that exposes no stream at all. A real `fetch` response never
    // takes this path; it is the compatibility path for a stub. The body is
    // read in one piece and measured afterwards, which is a weaker bound than
    // the streaming one but still refuses an oversized body.
    let text: string;
    try {
      text = await response.text();
    } catch {
      throw readFailure(provider, deadline, timeoutMs);
    }
    // A UTF-8 encoding is never shorter than the string it encodes, so the
    // cheap check is enough to refuse a grossly oversized body before the
    // exact measurement allocates anything.
    if (text.length > limit || utf8Length(text) > limit) {
      throw responseTooLargeError(provider, limit, 'unstreamed body');
    }
    return text;
  }

  if (body === null) {
    return '';
  }

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = '';

  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      const value = chunk.value;
      if (value === undefined) {
        continue;
      }
      received += typeof value === 'string' ? utf8Length(value) : value.byteLength;
      if (received > limit) {
        await cancelQuietly(reader);
        throw responseTooLargeError(provider, limit, 'streamed body');
      }
      text += typeof value === 'string' ? value : decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return text;
  } catch (error: unknown) {
    if (isProviderError(error)) {
      throw error;
    }
    throw readFailure(provider, deadline, timeoutMs);
  } finally {
    releaseQuietly(reader);
  }
}

/** Maps a failed body read onto the right typed provider error. */
function readFailure(provider: ProviderId, deadline: Deadline, timeoutMs: number): ProviderError {
  if (deadline.didTimeOut()) {
    return providerError('timeout', provider, `provider request timed out after ${timeoutMs}ms`);
  }
  if (deadline.didCallerAbort()) {
    return providerError('timeout', provider, 'provider request was aborted by the caller');
  }
  return providerError('malformed-response', provider, 'provider response body could not be read');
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
  const maxResponseBytes = clampResponseBytes(request.maxResponseBytes);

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

    // The declared length is checked first: a response that announces an
    // oversized body is refused without a single body byte being read.
    const declared = declaredContentLength(response);
    if (declared !== undefined && declared > maxResponseBytes) {
      await discardBody(response);
      throw responseTooLargeError(request.provider, maxResponseBytes, 'declared content-length');
    }

    const text = await readBoundedText(
      response,
      maxResponseBytes,
      request.provider,
      deadline,
      timeoutMs,
    );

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
