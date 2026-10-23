/**
 * The adapters' refusal paths.
 *
 * Each adapter is the boundary between the server's own candidate set and a
 * third party's answer. The properties pinned here are the ones that keep
 * that boundary honest:
 *
 *  - a candidate set the provider's protocol cannot carry is refused
 *    *before* the request is made, not by the provider's own error;
 *  - a credential that is incomplete for the provider it was issued for is
 *    refused, and never silently completed;
 *  - a response that carries nothing optional — no model, no confidence, no
 *    distribution, no token counts — is still a usable answer;
 *  - the mock answers for a model it does not know, and refuses an empty
 *    candidate set rather than guessing.
 */

import { ProviderError, type DecisionContext, type DecisionInput } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import { createClefAdapter } from '../clef.js';
import { createJevAdapter } from '../jev.js';
import { createMockAdapter, MOCK_DEFAULT_MODEL } from '../mock.js';
import { createOpenAiAdapter } from '../openai.js';
import type { FetchLike, ProviderResponseLike } from '../http.js';
import { TEST_CANDIDATES, TEST_INPUT } from '../fixtures/common.js';

/** Builds a decision context. */
function context(overrides: Partial<DecisionContext> = {}): DecisionContext {
  return {
    requestId: 'req-adapters-1',
    signal: new AbortController().signal,
    timeoutMs: 5_000,
    model: 'jev-latest',
    ...overrides,
  };
}

/** A response that answers with the given JSON body. */
function answering(body: unknown): ProviderResponseLike {
  const text = JSON.stringify(body);
  const bytes = new TextEncoder().encode(text);
  return {
    ok: true,
    status: 200,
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

/** A `fetch` that always answers with the given body. */
function fetchAnswering(body: unknown): FetchLike {
  return () => Promise.resolve(answering(body));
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

/** The input with no candidates at all. */
const EMPTY_INPUT: DecisionInput = { position: TEST_INPUT.position, legalMoves: [] };

describe('the Clef adapter', () => {
  it('refuses a candidate set it cannot carry before it calls the provider', async () => {
    let called = false;
    const fetchImpl: FetchLike = () => {
      called = true;
      return Promise.resolve(answering({ success: true, result: {} }));
    };
    const adapter = createClefAdapter({
      env: { CLOUDFLARE_API_TOKEN: 'cf-token-value', CLOUDFLARE_ACCOUNT_ID: 'acct-1' },
      fetchImpl,
    });

    const error = await captureError(
      adapter.decideMove(EMPTY_INPUT, context({ model: 'clef-flash' })),
    );

    expect(error.kind).toBe('unknown');
    expect(error.message).toContain('candidate set of 0 moves');
    expect(called).toBe(false);
  });

  it('refuses a visitor’s token that carries no account identifier', async () => {
    const adapter = createClefAdapter({
      env: {},
      fetchImpl: fetchAnswering({ success: true, result: {} }),
    });

    const error = await captureError(
      adapter.decideMove(TEST_INPUT, {
        ...context({ model: 'clef-flash' }),
        credential: { provider: 'clef', apiKey: 'visitor-token' },
      }),
    );

    expect(error.kind).toBe('not-configured');
    expect(error.message).toContain('account id');
  });

  it('refuses a response that is not an envelope at all', async () => {
    const adapter = createClefAdapter({
      env: { CLOUDFLARE_API_TOKEN: 'cf-token-value', CLOUDFLARE_ACCOUNT_ID: 'acct-1' },
      fetchImpl: fetchAnswering(['not', 'an', 'envelope']),
    });

    const error = await captureError(
      adapter.decideMove(TEST_INPUT, context({ model: 'clef-flash' })),
    );

    expect(error.kind).toBe('malformed-response');
    expect(error.message).toContain('not a recognised envelope');
  });

  it('reports an error envelope that carries no usable code', async () => {
    const adapter = createClefAdapter({
      env: { CLOUDFLARE_API_TOKEN: 'cf-token-value', CLOUDFLARE_ACCOUNT_ID: 'acct-1' },
      fetchImpl: fetchAnswering({
        success: false,
        errors: ['a string, not an object', { code: 'not a number' }, { message: 'no code' }],
      }),
    });

    const error = await captureError(
      adapter.decideMove(TEST_INPUT, context({ model: 'clef-flash' })),
    );

    expect(error.kind).toBe('unavailable');
    // No code was usable, so no code is named.
    expect(error.message).not.toContain('codes');
  });

  it('reports an error envelope that carries no errors at all', async () => {
    const adapter = createClefAdapter({
      env: { CLOUDFLARE_API_TOKEN: 'cf-token-value', CLOUDFLARE_ACCOUNT_ID: 'acct-1' },
      fetchImpl: fetchAnswering({ success: false }),
    });

    const error = await captureError(
      adapter.decideMove(TEST_INPUT, context({ model: 'clef-flash' })),
    );

    expect(error.kind).toBe('unavailable');
    expect(error.message).not.toContain('codes');
  });

  it('accepts an answer that carries nothing optional', async () => {
    const adapter = createClefAdapter({
      env: { CLOUDFLARE_API_TOKEN: 'cf-token-value', CLOUDFLARE_ACCOUNT_ID: 'acct-1' },
      fetchImpl: fetchAnswering({
        success: true,
        result: { answers: { move: { type: 'choice', choice: 'c7c5' } } },
      }),
    });

    const result = await adapter.decideMove(TEST_INPUT, context({ model: 'clef-flash' }));

    expect(result.selectedId).toBe('c7c5');
    expect(result.probabilities).toBeUndefined();
    expect(result.confidence).toBeUndefined();
    // The model falls back to the one that was asked for.
    expect(result.model).toBe('clef-flash');
    expect(result.inputTokens).toBeUndefined();
  });
});

describe('the Jev adapter', () => {
  it('refuses a candidate set it cannot carry before it calls the provider', async () => {
    let called = false;
    const fetchImpl: FetchLike = () => {
      called = true;
      return Promise.resolve(answering({}));
    };
    const adapter = createJevAdapter({ env: { TYPESAFE_API_KEY: 'ts-value' }, fetchImpl });

    const error = await captureError(adapter.decideMove(EMPTY_INPUT, context()));

    expect(error.kind).toBe('unknown');
    expect(error.message).toContain('candidate set of 0 moves');
    expect(called).toBe(false);
  });

  it('accepts an answer that names no model version', async () => {
    const adapter = createJevAdapter({
      env: { TYPESAFE_API_KEY: 'ts-value' },
      fetchImpl: fetchAnswering({ answers: { move: { type: 'choice', choice: 'c7c5' } } }),
    });

    const result = await adapter.decideMove(TEST_INPUT, context());

    // The model falls back to the alias that was asked for.
    expect(result.model).toBe('jev-latest');
    expect(result.selectedId).toBe('c7c5');
  });
});

describe('the OpenAI adapter', () => {
  it('accepts an answer with no distribution at all', async () => {
    const adapter = createOpenAiAdapter({
      env: { OPENAI_API_KEY: 'sk-value' },
      fetchImpl: fetchAnswering({ answers: [{ type: 'choice', name: 'move', choice: 'c7c5' }] }),
    });

    const result = await adapter.decideMove(TEST_INPUT, context({ model: 'gpt-6-luna' }));

    expect(result.selectedId).toBe('c7c5');
    expect(result.probabilities).toBeUndefined();
    expect(result.confidence).toBeUndefined();
    expect(result.inputTokens).toBeUndefined();
    // No model in the response, so the requested one is reported.
    expect(result.model).toBe('gpt-6-luna');
  });

  it('drops the probabilities of moves that were never offered', async () => {
    const adapter = createOpenAiAdapter({
      env: { OPENAI_API_KEY: 'sk-value' },
      fetchImpl: fetchAnswering({
        answers: [
          {
            type: 'choice',
            name: 'move',
            choice: 'c7c5',
            probabilities: [
              { value: 'h7h5', probability: 0.9 },
              { value: 'c7c5', probability: 0.3 },
              { value: 'c7c5', probability: 0.2 },
            ],
          },
        ],
      }),
    });

    const result = await adapter.decideMove(TEST_INPUT, context({ model: 'gpt-6-luna' }));

    // Only the offered move survives, and the first entry for it wins.
    expect(result.probabilities).toEqual({ c7c5: 0.3 });
  });

  it('reports no distribution when none of the entries were offered', async () => {
    const adapter = createOpenAiAdapter({
      env: { OPENAI_API_KEY: 'sk-value' },
      fetchImpl: fetchAnswering({
        answers: [
          {
            type: 'choice',
            name: 'move',
            choice: 'c7c5',
            probabilities: [{ value: 'h7h5', probability: 0.9 }],
          },
        ],
      }),
    });

    const result = await adapter.decideMove(TEST_INPUT, context({ model: 'gpt-6-luna' }));

    expect(result.probabilities).toBeUndefined();
  });

  it('refuses an answer that is neither a choice nor a refusal', async () => {
    const adapter = createOpenAiAdapter({
      env: { OPENAI_API_KEY: 'sk-value' },
      fetchImpl: fetchAnswering({
        answers: [{ type: 'commentary', name: 'move', choice: 'c7c5' }],
      }),
    });

    const error = await captureError(
      adapter.decideMove(TEST_INPUT, context({ model: 'gpt-6-luna' })),
    );

    expect(error.kind).toBe('malformed-response');
    expect(error.message).toContain('commentary');
  });

  it('reads the prompt token count when there is no input token count', async () => {
    const adapter = createOpenAiAdapter({
      env: { OPENAI_API_KEY: 'sk-value' },
      fetchImpl: fetchAnswering({
        answers: [{ type: 'choice', name: 'move', choice: 'c7c5' }],
        model: 'gpt-6-luna',
        usage: { prompt_tokens: 512 },
      }),
    });

    const result = await adapter.decideMove(TEST_INPUT, context({ model: 'gpt-6-luna' }));

    expect(result.inputTokens).toBe(512);
  });
});

describe('the mock provider', () => {
  it('answers under its own default model when it is asked for another', async () => {
    const adapter = createMockAdapter();

    const result = await adapter.decideMove(TEST_INPUT, context({ model: 'something-else' }));

    expect(result.model).toBe(MOCK_DEFAULT_MODEL);
    expect(result.selectedId).toBeTruthy();
  });

  it('waits for the latency it was configured with', async () => {
    const adapter = createMockAdapter({ latencyMs: 15 });
    const startedAt = Date.now();

    const result = await adapter.decideMove(TEST_INPUT, context());

    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(10);
    expect(result.selectedId).toBeTruthy();
  });

  it('gives up when the caller aborts while it is waiting', async () => {
    const adapter = createMockAdapter({ latencyMs: 50 });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 5);

    const error = await captureError(
      adapter.decideMove(TEST_INPUT, context({ signal: controller.signal })),
    );

    expect(error.kind).toBe('timeout');
    expect(error.message).toContain('aborted by the caller');
  });

  it('refuses to answer without a candidate set', async () => {
    const adapter = createMockAdapter();

    const error = await captureError(adapter.decideMove(EMPTY_INPUT, context()));

    expect(error.kind).toBe('unknown');
    expect(error.message).toContain('candidate set was empty');
  });

  it('answers for every candidate that was offered', async () => {
    const adapter = createMockAdapter();

    const result = await adapter.decideMove(TEST_INPUT, context());

    expect(Object.keys(result.probabilities ?? {}).sort()).toEqual(
      TEST_CANDIDATES.map((move) => move.id).sort(),
    );
  });
});
