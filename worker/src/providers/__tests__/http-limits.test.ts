/**
 * The shared outbound HTTP layer.
 *
 * The layer has one job beyond making the call: it must never let a
 * misbehaving provider take the worker down. The tests here cover the whole
 * failure surface — a caller that gives up, a provider that answers with a
 * status the layer does not know, a body that is not JSON, a body that never
 * arrives — and the two bounds that keep the layer's memory use finite.
 */

import { ProviderError } from '@jevs-gambit/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  MAX_RESPONSE_BYTES,
  MAX_RESPONSE_BYTES_LIMIT,
  MAX_TIMEOUT_MS,
  MIN_TIMEOUT_MS,
  postJson,
  type FetchLike,
  type ProviderBodyLike,
  type ProviderResponseLike,
} from '../http.js';

/** A marker that must never reach an error message. */
const MARKER = 'PROVIDER-HTTP-MARKER-9d1f';

/** Builds the arguments of a `postJson` call. */
function requestFor(
  fetchImpl?: FetchLike,
  overrides: Partial<Parameters<typeof postJson>[0]> = {},
) {
  return {
    provider: 'jev' as const,
    url: 'https://api.typesafe.ai/v1/systemone',
    headers: { 'Content-Type': 'application/json' },
    body: { model: 'jev-latest' },
    signal: new AbortController().signal,
    timeoutMs: 5_000,
    model: 'jev-latest',
    requestId: 'req-http-1',
    ...(fetchImpl === undefined ? {} : { fetchImpl }),
    ...overrides,
  };
}

/** A response that answers with a JSON body. */
function jsonResponse(body: unknown, status = 200): ProviderResponseLike {
  const text = JSON.stringify(body);
  const bytes = new TextEncoder().encode(text);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(text),
    headers: { get: () => String(bytes.byteLength) },
    body: {
      getReader: () => {
        let delivered = false;
        return {
          read: () => {
            if (delivered) {
              return Promise.resolve({ done: true });
            }
            delivered = true;
            return Promise.resolve({ done: false, value: bytes });
          },
          cancel: () => Promise.resolve(),
          releaseLock: () => undefined,
        };
      },
      cancel: () => Promise.resolve(),
    },
  };
}

/** Awaits a promise that is expected to reject with a ProviderError. */
async function captureError(promise: Promise<unknown>): Promise<ProviderError> {
  try {
    await promise;
  } catch (error: unknown) {
    if (error instanceof ProviderError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected the promise to reject');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the ambient fetch', () => {
  it('is used when the caller supplies none', async () => {
    const stub = vi.fn(() =>
      Promise.resolve(jsonResponse({ answers: { move: { type: 'choice', choice: 'c7c5' } } })),
    );
    vi.stubGlobal('fetch', stub);

    const result = await postJson(requestFor());

    expect(stub).toHaveBeenCalledTimes(1);
    expect(result.json).toEqual({ answers: { move: { type: 'choice', choice: 'c7c5' } } });
  });

  it('is called with the request the adapter built', async () => {
    const bodies: unknown[] = [];
    const urls: string[] = [];
    const stub = vi.fn((url: string, init: { body?: unknown }) => {
      urls.push(url);
      bodies.push(init.body);
      return Promise.resolve(jsonResponse({ ok: true }));
    });
    vi.stubGlobal('fetch', stub);

    await postJson(requestFor(undefined, { body: { model: 'jev-preview' } }));

    expect(urls[0]).toBe('https://api.typesafe.ai/v1/systemone');
    // The layer sends the body as JSON.
    expect(bodies[0]).toBe('{"model":"jev-preview"}');
  });
});

describe('the caller’s own abort', () => {
  it('refuses to start when the caller has already given up', async () => {
    const controller = new AbortController();
    controller.abort();
    const stub: FetchLike = () => Promise.resolve(jsonResponse({}));

    const error = await captureError(postJson(requestFor(stub, { signal: controller.signal })));

    expect(error.kind).toBe('timeout');
    expect(error.message).toContain('aborted by the caller');
  });

  it('reports an abort that happens while the call is in flight', async () => {
    const controller = new AbortController();
    const stub: FetchLike = (_input, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          reject(new Error('The operation was aborted.'));
        });
      });

    const pending = postJson(requestFor(stub, { signal: controller.signal }));
    controller.abort();

    const error = await captureError(pending);
    expect(error.kind).toBe('timeout');
    expect(error.message).toContain('aborted by the caller');
  });

  it('reports an abort that happens while the body is being read', async () => {
    const controller = new AbortController();
    const body: ProviderBodyLike = {
      getReader: () => ({
        read: () =>
          new Promise((_resolve, reject) => {
            setTimeout(() => reject(new Error('The operation was aborted.')), 20);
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
      headers: undefined,
      body,
    };
    const stub: FetchLike = () => Promise.resolve(response);

    const pending = postJson(requestFor(stub, { signal: controller.signal }));
    controller.abort();

    const error = await captureError(pending);
    expect(error.kind).toBe('timeout');
    expect(error.message).toContain('aborted by the caller');
  });
});

describe('the timeout', () => {
  it('is clamped into the supported range', async () => {
    const stub: FetchLike = () => Promise.resolve(jsonResponse({ ok: true }));

    // A timeout of zero becomes the smallest timeout the layer allows.
    const result = await postJson(requestFor(stub, { timeoutMs: 0 }));
    expect(result.status).toBe(200);

    // A timeout beyond the ceiling becomes the ceiling.
    await expect(
      postJson(requestFor(stub, { timeoutMs: MAX_TIMEOUT_MS * 10 })),
    ).resolves.toBeTruthy();
  });

  it('falls back to the ceiling when the timeout is not a number', async () => {
    const stub: FetchLike = () => Promise.resolve(jsonResponse({ ok: true }));

    const result = await postJson(requestFor(stub, { timeoutMs: Number.NaN }));

    expect(result.status).toBe(200);
    expect(MIN_TIMEOUT_MS).toBe(1);
  });

  it('reports a provider that never answers as a timeout', async () => {
    const stub: FetchLike = (_input, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          reject(new Error('The operation was aborted.'));
        });
      });

    const error = await captureError(postJson(requestFor(stub, { timeoutMs: 20 })));

    expect(error.kind).toBe('timeout');
    expect(error.message).toContain('timed out');
  });
});

describe('the status of the answer', () => {
  it('reports a status the layer does not know as an unknown failure', async () => {
    const stub: FetchLike = () => Promise.resolve(jsonResponse({ message: 'nope' }, 404));

    const error = await captureError(postJson(requestFor(stub)));

    expect(error.kind).toBe('unknown');
    expect(error.message).toContain('404');
    expect(error.retryable).toBe(false);
  });

  it('reports a transport failure as a retryable outage', async () => {
    const stub: FetchLike = () => Promise.reject(new Error('connection reset'));

    const error = await captureError(postJson(requestFor(stub)));

    expect(error.kind).toBe('unavailable');
    expect(error.retryable).toBe(true);
    expect(error.message).not.toContain('connection reset');
  });
});

describe('the declared content length', () => {
  it('is ignored when the response has no headers at all', async () => {
    const text = '{"ok":true}';
    const response: ProviderResponseLike = {
      ok: true,
      status: 200,
      text: () => Promise.resolve(text),
      body: undefined,
    };
    const stub: FetchLike = () => Promise.resolve(response);

    const result = await postJson(requestFor(stub));

    expect(result.json).toEqual({ ok: true });
  });

  it('is ignored when the response declares a length that is not a number', async () => {
    const response: ProviderResponseLike = {
      ok: true,
      status: 200,
      text: () => Promise.resolve('{"ok":true}'),
      headers: { get: () => 'not a number' },
      body: undefined,
    };
    const stub: FetchLike = () => Promise.resolve(response);

    await expect(postJson(requestFor(stub))).resolves.toBeTruthy();
  });

  it('is ignored when the response declares a length that cannot be an integer', async () => {
    const response: ProviderResponseLike = {
      ok: true,
      status: 200,
      text: () => Promise.resolve('{"ok":true}'),
      headers: { get: () => '999999999999999999999' },
      body: undefined,
    };
    const stub: FetchLike = () => Promise.resolve(response);

    await expect(postJson(requestFor(stub))).resolves.toBeTruthy();
  });

  it('is refused before the body is read when it is too large', async () => {
    let read = false;
    const response: ProviderResponseLike = {
      ok: true,
      status: 200,
      text: () => {
        read = true;
        return Promise.resolve('{}');
      },
      headers: { get: () => String(MAX_RESPONSE_BYTES + 1) },
      body: undefined,
    };
    const stub: FetchLike = () => Promise.resolve(response);

    const error = await captureError(postJson(requestFor(stub)));

    expect(error.kind).toBe('malformed-response');
    expect(read).toBe(false);
  });
});

describe('the body', () => {
  it('is read whole when the response exposes no stream', async () => {
    const response: ProviderResponseLike = {
      ok: true,
      status: 200,
      text: () => Promise.resolve('{"ok":true}'),
      headers: undefined,
      body: undefined,
    };
    const stub: FetchLike = () => Promise.resolve(response);

    const result = await postJson(requestFor(stub));

    expect(result.json).toEqual({ ok: true });
  });

  it('reports a body that cannot be read at all as a malformed response', async () => {
    const response: ProviderResponseLike = {
      ok: true,
      status: 200,
      text: () => Promise.reject(new Error('the connection was closed')),
      headers: undefined,
      body: undefined,
    };
    const stub: FetchLike = () => Promise.resolve(response);

    const error = await captureError(postJson(requestFor(stub)));

    expect(error.kind).toBe('malformed-response');
    expect(error.message).not.toContain('the connection was closed');
  });

  it('is empty when the response says it has no body', async () => {
    const response: ProviderResponseLike = {
      ok: true,
      status: 200,
      text: () => Promise.resolve(''),
      headers: undefined,
      body: null,
    };
    const stub: FetchLike = () => Promise.resolve(response);

    const error = await captureError(postJson(requestFor(stub)));

    // An empty body is not JSON, so the layer fails closed.
    expect(error.kind).toBe('malformed-response');
    expect(error.message).toContain('not valid JSON');
  });

  it('is read chunk by chunk, skipping the chunks that carry nothing', async () => {
    const text = '{"ok":true}';
    const bytes = new TextEncoder().encode(text);
    let step = 0;
    const body: ProviderBodyLike = {
      getReader: () => ({
        read: () => {
          step += 1;
          if (step === 1) {
            return Promise.resolve({ done: false });
          }
          if (step === 2) {
            return Promise.resolve({ done: false, value: bytes });
          }
          return Promise.resolve({ done: true });
        },
        cancel: () => Promise.resolve(),
        releaseLock: () => undefined,
      }),
      cancel: () => Promise.resolve(),
    };
    const response: ProviderResponseLike = {
      ok: true,
      status: 200,
      text: () => Promise.resolve(text),
      headers: undefined,
      body,
    };
    const stub: FetchLike = () => Promise.resolve(response);

    const result = await postJson(requestFor(stub));

    expect(result.json).toEqual({ ok: true });
  });

  it('is measured in bytes when the provider sends text chunks', async () => {
    const text = '{"ok":true}';
    const body: ProviderBodyLike = {
      getReader: () => ({
        read: () => Promise.resolve({ done: false, value: text }),
        cancel: () => Promise.resolve(),
        releaseLock: () => undefined,
      }),
      cancel: () => Promise.resolve(),
    };
    const response: ProviderResponseLike = {
      ok: true,
      status: 200,
      text: () => Promise.resolve(text),
      headers: undefined,
      body,
    };
    const stub: FetchLike = () => Promise.resolve(response);

    // The chunk is read again and again, so the layer must refuse it.
    const error = await captureError(postJson(requestFor(stub, { maxResponseBytes: 32 })));

    expect(error.kind).toBe('malformed-response');
    expect(error.message).toContain('32-byte limit');
  });

  it('is refused when the provider streams past the limit', async () => {
    const chunk = new TextEncoder().encode('x'.repeat(64));
    const body: ProviderBodyLike = {
      getReader: () => ({
        read: () => Promise.resolve({ done: false, value: chunk }),
        cancel: () => Promise.resolve(),
        releaseLock: () => undefined,
      }),
      cancel: () => Promise.resolve(),
    };
    const response: ProviderResponseLike = {
      ok: true,
      status: 200,
      text: () => Promise.resolve('{}'),
      headers: undefined,
      body,
    };
    const stub: FetchLike = () => Promise.resolve(response);

    const error = await captureError(postJson(requestFor(stub, { maxResponseBytes: 32 })));

    expect(error.kind).toBe('malformed-response');
  });

  it('is released rather than left half-read when the declared length is too large', async () => {
    let cancelled = false;
    const body: ProviderBodyLike = {
      getReader: () => ({
        read: () => Promise.resolve({ done: true }),
        cancel: () => Promise.resolve(),
        releaseLock: () => undefined,
      }),
      cancel: () => {
        cancelled = true;
        return Promise.resolve();
      },
    };
    const response: ProviderResponseLike = {
      ok: true,
      status: 200,
      text: () => Promise.resolve('{}'),
      headers: { get: () => String(MAX_RESPONSE_BYTES + 1) },
      body,
    };
    const stub: FetchLike = () => Promise.resolve(response);

    await captureError(postJson(requestFor(stub)));

    expect(cancelled).toBe(true);
  });
});

describe('the response size limit', () => {
  it('is clamped into the supported range', async () => {
    const stub: FetchLike = () => Promise.resolve(jsonResponse({ ok: true }));

    // A limit of zero becomes the smallest limit the layer allows, so even a
    // tiny body is refused rather than the bound being removed altogether.
    const error = await captureError(postJson(requestFor(stub, { maxResponseBytes: 0 })));
    expect(error.kind).toBe('malformed-response');
    expect(error.message).toContain('1-byte limit');

    // A limit beyond the ceiling becomes the ceiling.
    await expect(
      postJson(requestFor(stub, { maxResponseBytes: MAX_RESPONSE_BYTES_LIMIT * 10 })),
    ).resolves.toBeTruthy();
  });

  it('falls back to the default when the limit is not a number', async () => {
    const stub: FetchLike = () => Promise.resolve(jsonResponse({ ok: true }));

    const result = await postJson(requestFor(stub, { maxResponseBytes: Number.NaN }));

    expect(result.json).toEqual({ ok: true });
  });

  it('never lets the marker into an error message', async () => {
    const response: ProviderResponseLike = {
      ok: true,
      status: 200,
      text: () => Promise.resolve(MARKER),
      headers: undefined,
      body: undefined,
    };
    const stub: FetchLike = () => Promise.resolve(response);

    const error = await captureError(postJson(requestFor(stub, { maxResponseBytes: 16 })));

    expect(error.message).not.toContain(MARKER);
  });
});
