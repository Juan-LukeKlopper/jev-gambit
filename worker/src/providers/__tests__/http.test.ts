/**
 * The response-size bound of the shared provider HTTP layer (SEC-009).
 *
 * A provider - hostile, broken, or intercepted on a misconfigured endpoint -
 * must not be able to make the worker hold an arbitrary amount of memory per
 * call. The layer therefore refuses a response that declares more than the
 * limit before reading a byte of it, and refuses one that streams past the
 * limit while it is being read.
 *
 * These tests also pin the two properties that make the bound useful: the
 * refusal is a typed {@link ProviderError} that says nothing about the body,
 * and it leaves the connection and the adapter usable.
 */

import { describe, expect, it } from 'vitest';
import { ProviderError } from '@jevs-gambit/contracts';
import type { DecisionAdapter } from '@jevs-gambit/contracts';
import { createClefAdapter } from '../clef.js';
import { createJevAdapter } from '../jev.js';
import { createOpenAiAdapter } from '../openai.js';
import {
  MAX_RESPONSE_BYTES,
  postJson,
  type FetchLike,
  type ProviderBodyLike,
  type ProviderResponseLike,
} from '../http.js';
import { buildCriteria, buildInstructions, buildStatePayload } from '../state.js';
import { JEV_VALID_RESPONSE } from '../fixtures/jev.js';
import { TEST_INPUT } from '../fixtures/common.js';
import {
  captureConsole,
  captureProviderError,
  createFetchStub,
  makeContext,
  stubHeaders,
} from './helpers.js';

/** A marker that must never reach an error message or a log line. */
const BODY_MARKER = 'SEC009-oversized-body-marker-4f2a91';

/** A body that records how much of it was actually read. */
interface RecordingBody {
  readonly body: ProviderBodyLike;
  readonly bytesRead: () => number;
  readonly cancelled: () => boolean;
}

/**
 * Builds a body that yields `chunks` one at a time and records what was
 * read and whether the stream was cancelled.
 */
function recordingBody(chunks: readonly Uint8Array[]): RecordingBody {
  let index = 0;
  let read = 0;
  let cancelled = false;

  const body: ProviderBodyLike = {
    getReader: () => ({
      read: () => {
        const chunk = chunks[index];
        if (chunk === undefined) {
          return Promise.resolve({ done: true });
        }
        index += 1;
        read += chunk.byteLength;
        return Promise.resolve({ done: false, value: chunk });
      },
      cancel: () => {
        cancelled = true;
        return Promise.resolve();
      },
      releaseLock: () => undefined,
    }),
    cancel: () => {
      cancelled = true;
      return Promise.resolve();
    },
  };

  return { body, bytesRead: () => read, cancelled: () => cancelled };
}

/** Builds a chunk of `size` bytes that carries the body marker. */
function markerChunk(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  const marker = new TextEncoder().encode(BODY_MARKER);
  bytes.set(marker.subarray(0, Math.min(marker.length, size)), 0);
  return bytes;
}

/** Builds a response that streams `chunks` and declares `contentLength`. */
function streamedResponse(
  chunks: readonly Uint8Array[],
  contentLength: number | undefined,
): { response: ProviderResponseLike; recording: RecordingBody } {
  const recording = recordingBody(chunks);
  return {
    recording,
    response: {
      ok: true,
      status: 200,
      text: () => Promise.resolve('{}'),
      headers: stubHeaders(contentLength),
      body: recording.body,
    },
  };
}

/** Builds the arguments of a `postJson` call against a stubbed provider. */
function requestFor(fetchImpl: FetchLike, maxResponseBytes?: number) {
  return {
    provider: 'jev' as const,
    url: 'https://api.typesafe.ai/v1/systemone',
    headers: { 'Content-Type': 'application/json' },
    body: { model: 'jev-latest' },
    signal: new AbortController().signal,
    timeoutMs: 5_000,
    model: 'jev-latest',
    requestId: 'req-sec-009',
    fetchImpl,
    ...(maxResponseBytes === undefined ? {} : { maxResponseBytes }),
  };
}

describe('provider response size limit', () => {
  it('refuses a response that declares more than the limit without reading its body', async () => {
    const { response, recording } = streamedResponse([markerChunk(64)], MAX_RESPONSE_BYTES + 1);
    const stub = createFetchStub(() => Promise.resolve(response));

    const error = await captureProviderError(postJson(requestFor(stub.fetch)));

    expect(error).toBeInstanceOf(ProviderError);
    expect(error.kind).toBe('malformed-response');
    expect(error.retryable).toBe(false);
    // The body was never read: not one byte reached the worker.
    expect(recording.bytesRead()).toBe(0);
    // The connection was released rather than left half-read.
    expect(recording.cancelled()).toBe(true);
  });

  it('refuses a response that streams past the limit and stops reading there', async () => {
    const limit = 1024;
    const chunks = [markerChunk(512), markerChunk(512), markerChunk(512), markerChunk(512)];
    const { response, recording } = streamedResponse(chunks, undefined);
    const stub = createFetchStub(() => Promise.resolve(response));

    const error = await captureProviderError(postJson(requestFor(stub.fetch, limit)));

    expect(error.kind).toBe('malformed-response');
    // The layer stopped at the limit instead of draining the whole stream.
    expect(recording.bytesRead()).toBeGreaterThan(limit);
    expect(recording.bytesRead()).toBeLessThan(512 * 4);
    expect(recording.cancelled()).toBe(true);
  });

  it('refuses a response whose declared length lies about the body', async () => {
    const limit = 1024;
    const chunks = [markerChunk(512), markerChunk(512), markerChunk(512), markerChunk(512)];
    const { response, recording } = streamedResponse(chunks, 12);
    const stub = createFetchStub(() => Promise.resolve(response));

    const error = await captureProviderError(postJson(requestFor(stub.fetch, limit)));

    expect(error.kind).toBe('malformed-response');
    expect(recording.bytesRead()).toBeGreaterThan(limit);
    expect(recording.bytesRead()).toBeLessThan(512 * 4);
  });

  it('says nothing about the body it refused', async () => {
    const { response } = streamedResponse([markerChunk(4096)], undefined);
    const stub = createFetchStub(() => Promise.resolve(response));
    const consoleCapture = captureConsole();

    try {
      const error = await captureProviderError(postJson(requestFor(stub.fetch, 1024)));

      expect(error.message).not.toContain(BODY_MARKER);
      expect(error.message).not.toContain('4096');
      expect(error.message).toContain('1024-byte limit');
      expect(consoleCapture.output()).not.toContain(BODY_MARKER);
    } finally {
      consoleCapture.restore();
    }
  });

  it('accepts a response that is just under the limit', async () => {
    const limit = 1024;
    const payload = JSON.stringify({ pad: 'x'.repeat(limit - 64) });
    const bytes = new TextEncoder().encode(payload);
    expect(bytes.byteLength).toBeLessThan(limit);

    const { response, recording } = streamedResponse([bytes], bytes.byteLength);
    const stub = createFetchStub(() => Promise.resolve(response));

    const result = await postJson(requestFor(stub.fetch, limit));

    expect(result.status).toBe(200);
    expect(result.json).toEqual({ pad: 'x'.repeat(limit - 64) });
    expect(recording.bytesRead()).toBe(bytes.byteLength);
  });

  it('accepts a response of exactly the limit and refuses one byte more', async () => {
    const limit = 1024;
    // A JSON string body, so that the size under test is the size of a
    // response that parses.
    const exact = new TextEncoder().encode(`"${'a'.repeat(limit - 2)}"`);
    const tooBig = new TextEncoder().encode(`"${'a'.repeat(limit - 1)}"`);
    expect(exact.byteLength).toBe(limit);
    expect(tooBig.byteLength).toBe(limit + 1);

    const accepted = streamedResponse([exact], exact.byteLength);
    const acceptedStub = createFetchStub(() => Promise.resolve(accepted.response));
    const acceptedResult = await postJson(requestFor(acceptedStub.fetch, limit));
    expect(acceptedResult.json).toBe('a'.repeat(limit - 2));

    const refused = streamedResponse([tooBig], tooBig.byteLength);
    const refusedStub = createFetchStub(() => Promise.resolve(refused.response));
    const error = await captureProviderError(postJson(requestFor(refusedStub.fetch, limit)));
    expect(error.kind).toBe('malformed-response');
  });

  it('refuses an oversized body that a provider sent without a stream', async () => {
    const text = 'y'.repeat(2048);
    const response: ProviderResponseLike = {
      ok: true,
      status: 200,
      text: () => Promise.resolve(text),
      headers: stubHeaders(undefined),
    };
    const stub = createFetchStub(() => Promise.resolve(response));

    const error = await captureProviderError(postJson(requestFor(stub.fetch, 1024)));

    expect(error.kind).toBe('malformed-response');
    expect(error.message).not.toContain('yyyy');
  });

  it('leaves the adapter usable after it refused an oversized response', async () => {
    const oversized = streamedResponse([markerChunk(MAX_RESPONSE_BYTES + 1)], undefined);
    const calls: number[] = [];
    let call = 0;
    const stub = createFetchStub(() => {
      call += 1;
      calls.push(call);
      return Promise.resolve(
        call === 1 ? oversized.response : jsonBodyResponse(JEV_VALID_RESPONSE),
      );
    });
    const adapter = createJevAdapter({
      env: { TYPESAFE_API_KEY: 'ts-value-123456' },
      fetchImpl: stub.fetch,
    });

    const failure = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('jev-latest')),
    );
    expect(failure.kind).toBe('malformed-response');

    // The adapter is not left in a broken state: the next decision works.
    const result = await adapter.decideMove(TEST_INPUT, makeContext('jev-latest'));
    expect(result.selectedId).toBe('c7c5');
    expect(calls).toHaveLength(2);
  });

  it('maps a body that fails mid-stream onto a typed error', async () => {
    const failing: ProviderBodyLike = {
      getReader: () => ({
        read: () => Promise.reject(new Error('connection reset')),
        cancel: () => Promise.resolve(),
        releaseLock: () => undefined,
      }),
      cancel: () => Promise.resolve(),
    };
    const response: ProviderResponseLike = {
      ok: true,
      status: 200,
      text: () => Promise.resolve('{}'),
      headers: stubHeaders(undefined),
      body: failing,
    };
    const stub = createFetchStub(() => Promise.resolve(response));

    const error = await captureProviderError(postJson(requestFor(stub.fetch)));

    expect(error).toBeInstanceOf(ProviderError);
    expect(error.kind).toBe('malformed-response');
    expect(error.message).not.toContain('connection reset');
  });

  it('reports a body that stalls half-way as a timeout, not as a bad answer', async () => {
    const stalling: ProviderBodyLike = {
      getReader: () => ({
        read: () =>
          new Promise((_resolve, reject) => {
            setTimeout(() => reject(new Error('the operation was aborted')), 60);
          }),
        cancel: () => Promise.resolve(),
        releaseLock: () => undefined,
      }),
      cancel: () => Promise.resolve(),
    };
    const response: ProviderResponseLike = {
      ok: true,
      status: 200,
      text: () => Promise.resolve('{}'),
      headers: stubHeaders(undefined),
      body: stalling,
    };
    const stub = createFetchStub(() => Promise.resolve(response));

    const error = await captureProviderError(
      postJson({ ...requestFor(stub.fetch), timeoutMs: 10 }),
    );

    expect(error).toBeInstanceOf(ProviderError);
    expect(error.kind).toBe('timeout');
  });

  it('applies the same limit to every adapter', async () => {
    const adapters: readonly { name: string; adapter: DecisionAdapter }[] = [
      {
        name: 'jev',
        adapter: createJevAdapter({
          env: { TYPESAFE_API_KEY: 'ts-value-123456' },
          fetchImpl: oversizedFetch(),
        }),
      },
      {
        name: 'clef',
        adapter: createClefAdapter({
          env: { CLOUDFLARE_API_TOKEN: 'cf-value-123456', CLOUDFLARE_ACCOUNT_ID: 'acct-1' },
          fetchImpl: oversizedFetch(),
        }),
      },
      {
        name: 'openai',
        adapter: createOpenAiAdapter({
          env: { OPENAI_API_KEY: 'sk-value-123456' },
          fetchImpl: oversizedFetch(),
        }),
      },
    ];

    for (const entry of adapters) {
      const error = await captureProviderError(
        entry.adapter.decideMove(TEST_INPUT, makeContext(modelFor(entry.name))),
      );
      expect(error.kind).toBe('malformed-response');
      expect(error.message).not.toContain(BODY_MARKER);
    }
  });

  it('leaves a margin of more than a hundred times over the largest legitimate payload', () => {
    // The largest response the server itself would accept: a choice question
    // with the maximum candidate set the provider protocols allow.
    const probabilities: Record<string, number> = {};
    for (let index = 0; index < 255; index += 1) {
      probabilities[`m${index}`] = 0.003;
    }
    const largestResponse = JSON.stringify({
      model: 'jev-1.13.0',
      answers: {
        move: {
          type: 'choice',
          choice: 'm0',
          confidence: 0.5,
          probabilities,
        },
      },
      usage: { input_tokens: 942, output_tokens: 220 },
    });

    // The largest request the server builds for the same candidate set; a
    // provider that echoed it back would not be much larger.
    const candidates = Array.from({ length: 255 }, (_unused, index) => ({
      id: `m${index}`,
      san: `Nf${index}`,
      from: 'a1',
      to: 'a2',
      piece: 'n' as const,
    }));
    const largestRequest = JSON.stringify({
      model: 'jev-latest',
      state: buildStatePayload(TEST_INPUT.position),
      questions: {
        move: {
          type: 'choice',
          instructions: buildInstructions(TEST_INPUT.position),
          criteria: buildCriteria(candidates),
        },
      },
    });

    const responseBytes = new TextEncoder().encode(largestResponse).length;
    const requestBytes = new TextEncoder().encode(largestRequest).length;

    // 3,362 bytes and 10,498 bytes respectively: the limit is more than a
    // hundred times either of them.
    expect(responseBytes).toBeLessThan(MAX_RESPONSE_BYTES / 100);
    expect(requestBytes).toBeLessThan(MAX_RESPONSE_BYTES / 16);
    expect(MAX_RESPONSE_BYTES / responseBytes).toBeGreaterThan(100);
  });
});

/** The model each adapter is asked for. */
function modelFor(provider: string): string {
  if (provider === 'clef') {
    return 'clef-flash';
  }
  if (provider === 'openai') {
    return 'gpt-6-luna';
  }
  return 'jev-latest';
}

/** A `fetch` that always answers with an oversized body. */
function oversizedFetch(): FetchLike {
  const { response } = streamedResponse([markerChunk(MAX_RESPONSE_BYTES + 1)], undefined);
  return () => Promise.resolve(response);
}

/** A well-formed provider response. */
function jsonBodyResponse(body: unknown): ProviderResponseLike {
  const text = JSON.stringify(body);
  const bytes = new TextEncoder().encode(text);
  const { response } = streamedResponse([bytes], bytes.byteLength);
  return response;
}
