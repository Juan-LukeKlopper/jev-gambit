/**
 * Test helpers for the provider adapters.
 *
 * Nothing in this directory talks to a real provider: `fetch` is always
 * replaced with a stub, so the suite runs offline and without credentials.
 */

import { ProviderError, type DecisionContext, type ProviderId } from '@jevs-gambit/contracts';
import { vi } from 'vitest';
import type { FetchLike, ProviderRequestInit, ProviderResponseLike } from '../http.js';

/** A captured outbound request. */
export interface CapturedRequest {
  readonly url: string;
  readonly init: ProviderRequestInit;
}

/** A `fetch` stub that records what it was called with. */
export interface FetchStub {
  readonly fetch: FetchLike;
  readonly calls: CapturedRequest[];
}

/** Builds a JSON response for the stub. */
export function jsonResponse(status: number, body: unknown): ProviderResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(JSON.stringify(body)),
  };
}

/** Builds a non-JSON response for the stub. */
export function textResponse(status: number, text: string): ProviderResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(text),
  };
}

/**
 * A `fetch` that never answers, and that rejects when the request is
 * aborted — the behaviour a real `fetch` has.
 */
export function neverSettlingFetch(): FetchLike {
  return (_input, init) =>
    new Promise<ProviderResponseLike>((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const error = new Error('The operation was aborted.');
        error.name = 'AbortError';
        reject(error);
      });
    });
}

/** Creates a recording `fetch` stub. */
export function createFetchStub(
  handler: (call: CapturedRequest) => Promise<ProviderResponseLike>,
): FetchStub {
  const calls: CapturedRequest[] = [];
  const fetch: FetchLike = (url, init) => {
    const call: CapturedRequest = { url, init };
    calls.push(call);
    return handler(call);
  };
  return { fetch, calls };
}

/** Creates a stub that always answers with the same JSON body. */
export function createJsonStub(status: number, body: unknown): FetchStub {
  return createFetchStub(() => Promise.resolve(jsonResponse(status, body)));
}

/** Creates a recording stub whose request never settles. */
export function createNeverSettlingStub(): FetchStub {
  const calls: CapturedRequest[] = [];
  const never = neverSettlingFetch();
  const fetch: FetchLike = (url, init) => {
    calls.push({ url, init });
    return never(url, init);
  };
  return { fetch, calls };
}

/** The first captured request; fails the test when there was none. */
export function firstCall(stub: FetchStub): CapturedRequest {
  const call = stub.calls[0];
  if (call === undefined) {
    throw new Error('expected at least one captured request');
  }
  return call;
}

/** The JSON body of a captured request. */
export function capturedBody(call: CapturedRequest): Record<string, unknown> {
  return asRecord(JSON.parse(call.init.body));
}

/** Narrows an unknown value to a plain object. */
export function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('expected a JSON object');
  }
  return value as Record<string, unknown>;
}

/** Narrows an unknown value to an array. */
export function asArray(value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error('expected a JSON array');
  }
  return value as unknown[];
}

/** Builds a decision context for a provider model. */
export function makeContext(
  model: string,
  overrides: Partial<DecisionContext> = {},
): DecisionContext {
  return {
    requestId: 'req-test-0001',
    signal: new AbortController().signal,
    timeoutMs: 5_000,
    model,
    ...overrides,
  };
}

/** Awaits a promise that is expected to reject with a {@link ProviderError}. */
export async function captureProviderError(promise: Promise<unknown>): Promise<ProviderError> {
  try {
    await promise;
  } catch (error: unknown) {
    if (error instanceof ProviderError) {
      return error;
    }
    throw new Error(`expected a ProviderError, received ${String(error)}`, { cause: error });
  }
  throw new Error('expected the promise to reject');
}

/** Captures everything written to the console while a block runs. */
export function captureConsole(): { output: () => string; restore: () => void } {
  const lines: string[] = [];
  const record = (...args: unknown[]): void => {
    lines.push(args.map((value) => String(value)).join(' '));
  };

  const infoSpy = vi.spyOn(console, 'info').mockImplementation(record);
  const warnSpy = vi.spyOn(console, 'warn').mockImplementation(record);
  const errorSpy = vi.spyOn(console, 'error').mockImplementation(record);

  return {
    output: () => lines.join('\n'),
    restore: () => {
      infoSpy.mockRestore();
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    },
  };
}

/** The provider ids that own a billable credential. */
export const BILLABLE_PROVIDERS: readonly ProviderId[] = ['jev', 'clef', 'openai'];
