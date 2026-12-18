/**
 * The browser's Jev client: request shape, response validation and failure
 * handling. Every fetch is replaced with a stub, so no test touches a network
 * or spends a credential.
 */

import { createGame } from '@jevs-gambit/chess-core';
import type { DecisionState, LegalMove } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import { ApiError } from '../api/errors.js';
import {
  buildJevRequest,
  decideWithJev,
  filterProbabilities,
  JEV_DEFAULT_MODEL,
  JEV_RELAY_PATH,
  parseSystemOneResponse,
} from './jev-client.js';

const TEST_KEY = 'sk-test-key-12345678';

function gameContext(): { state: DecisionState; legalMoves: LegalMove[] } {
  const chess = createGame();
  const moved = chess.move({ from: 'e2', to: 'e4' });
  if (!moved.ok) {
    throw new Error('the test opening move should be legal');
  }
  return { state: chess.decisionState(), legalMoves: chess.legalMoves() };
}

function validBody(): Record<string, unknown> {
  return {
    model: 'jev-test-1',
    answers: {
      move: {
        type: 'choice',
        choice: 'e7e5',
        confidence: 0.7,
        probabilities: { e7e5: 0.7, c7c5: 0.2 },
      },
    },
    usage: { input_tokens: 120, output_tokens: 4 },
  };
}

async function expectApiError(
  promise: Promise<unknown>,
  code: string,
  status?: number,
): Promise<ApiError> {
  let caught: unknown;
  try {
    await promise;
  } catch (error: unknown) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ApiError);
  const error = caught as ApiError;
  expect(error.code).toBe(code);
  if (status !== undefined) {
    expect(error.status).toBe(status);
  }
  return error;
}

function parseError(body: unknown): ApiError {
  try {
    parseSystemOneResponse(body);
  } catch (error: unknown) {
    expect(error).toBeInstanceOf(ApiError);
    return error as ApiError;
  }
  throw new Error('expected parseSystemOneResponse to reject');
}

interface RecordedCall {
  readonly url: string;
  readonly init: RequestInit | undefined;
}

function recordingFetch(makeResponse: (call: RecordedCall) => Response): {
  calls: RecordedCall[];
  fetchImpl: typeof fetch;
} {
  const calls: RecordedCall[] = [];
  const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const call: RecordedCall = { url, init };
    calls.push(call);
    return Promise.resolve(makeResponse(call));
  }) as typeof fetch;
  return { calls, fetchImpl };
}

function responseStub(overrides: {
  readonly ok?: boolean;
  readonly status?: number;
  readonly headers?: Headers;
  readonly text?: () => Promise<string>;
}): Response {
  return {
    ok: overrides.ok ?? true,
    status: overrides.status ?? 200,
    headers: overrides.headers ?? new Headers(),
    text: overrides.text ?? (() => Promise.resolve('{}')),
  } as unknown as Response;
}

describe('building the TypeSafe request', () => {
  it('asks for a structured choice over the legal move identifiers', () => {
    const { state, legalMoves } = gameContext();
    const request = buildJevRequest(state, legalMoves, 'aggressive');
    const questions = request.questions as {
      move: {
        type: string;
        instructions: string;
        criteria: Record<string, { san: string }>;
      };
    };

    expect(request.model).toBe(JEV_DEFAULT_MODEL);
    expect(questions.move.type).toBe('choice');
    expect(questions.move.instructions).toBe(
      'Which legal chess move is the strongest attacking move for Black?',
    );
    expect(Object.keys(questions.move.criteria)).toHaveLength(20);
    expect(questions.move.criteria.e7e5?.san).toBe('e5');
    expect(request.state).toMatchObject({ sideToMove: 'black', inCheck: false });
  });

  it('refuses an empty or oversized candidate set', () => {
    const { state, legalMoves } = gameContext();
    expect(() => buildJevRequest(state, [], 'balanced')).toThrowError(/could not be offered/);
    const tooMany = Array.from({ length: 256 }, (_, index) => ({
      ...legalMoves[0],
      id: `m${index}`,
    })) as unknown as LegalMove[];
    expect(() => buildJevRequest(state, tooMany, 'balanced')).toThrowError(/could not be offered/);
  });
});

describe('parsing a System One response', () => {
  it('reads the documented fields and validates their ranges', () => {
    expect(parseSystemOneResponse(validBody())).toEqual({
      choice: 'e7e5',
      confidence: 0.7,
      probabilities: { e7e5: 0.7, c7c5: 0.2 },
      model: 'jev-test-1',
      inputTokens: 120,
      outputTokens: 4,
    });
    expect(
      parseSystemOneResponse({ answers: { move: { type: 'choice', choice: 'e7e5' } } }),
    ).toEqual({ choice: 'e7e5' });
  });

  it.each([
    ['not an object', null, 'not an object'],
    ['an array', [], 'not an object'],
    ['an invalid model', { ...validBody(), model: 7 }, 'invalid model'],
    ['an empty model', { ...validBody(), model: '' }, 'invalid model'],
    ['an overlong model', { ...validBody(), model: 'm'.repeat(129) }, 'invalid model'],
    ['missing answers', { model: 'jev-test-1' }, 'missing answers'],
    ['missing move answer', { answers: {} }, 'missing move answer'],
    [
      'the wrong answer type',
      { answers: { move: { type: 'text', choice: 'e7e5' } } },
      'unexpected answer type',
    ],
    ['a missing choice', { answers: { move: { type: 'choice' } } }, 'missing choice'],
    [
      'a confidence above one',
      {
        answers: { move: { type: 'choice', choice: 'e7e5', confidence: 2 } },
      },
      'invalid confidence',
    ],
    [
      'a NaN confidence',
      {
        answers: { move: { type: 'choice', choice: 'e7e5', confidence: Number.NaN } },
      },
      'invalid confidence',
    ],
    [
      'a non-object probability map',
      {
        answers: { move: { type: 'choice', choice: 'e7e5', probabilities: ['e7e5'] } },
      },
      'invalid probabilities',
    ],
    [
      'a probability above one',
      {
        answers: { move: { type: 'choice', choice: 'e7e5', probabilities: { e7e5: 1.5 } } },
      },
      'invalid probability',
    ],
    [
      'a non-numeric probability',
      {
        answers: { move: { type: 'choice', choice: 'e7e5', probabilities: { e7e5: 'high' } } },
      },
      'invalid probability',
    ],
    ['invalid usage', { ...validBody(), usage: 'lots' }, 'invalid usage'],
    [
      'a fractional token count',
      { ...validBody(), usage: { input_tokens: 1.5 } },
      'invalid token usage',
    ],
    [
      'a negative token count',
      { ...validBody(), usage: { output_tokens: -1 } },
      'invalid token usage',
    ],
  ])('rejects %s', (_label, body, detail) => {
    const error = parseError(body);
    expect(error.code).toBe('provider-error');
    expect(error.status).toBe(502);
    expect(error.message).toContain(detail);
    expect(error.message).toContain('No move was played');
    expect(error.message).not.toContain(TEST_KEY);
  });

  it('restricts a provider distribution to offered candidates', () => {
    const candidates = new Set(['e7e5', 'c7c5']);
    expect(filterProbabilities(undefined, candidates)).toBeUndefined();
    expect(filterProbabilities({ e7e5: 0.6, unknown: 0.3 }, candidates)).toEqual({ e7e5: 0.6 });
    expect(filterProbabilities({ unknown: 1 }, candidates)).toBeUndefined();
  });
});

describe('calling Jev through the relay', () => {
  it('sends the request without putting the key in the URL or body', async () => {
    const { state, legalMoves } = gameContext();
    const { calls, fetchImpl } = recordingFetch(
      () =>
        new Response(JSON.stringify(validBody()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );

    const decision = await decideWithJev({
      state,
      legalMoves,
      style: 'balanced',
      apiKey: `  ${TEST_KEY}  `,
      fetchImpl,
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(JEV_RELAY_PATH);
    expect(calls[0]?.url).not.toContain(TEST_KEY);
    const init = calls[0]?.init;
    expect(init?.method).toBe('POST');
    const headers = init?.headers as Record<string, string>;
    expect(headers.authorization).toBe(`Bearer ${TEST_KEY}`);
    expect(headers.accept).toBe('application/json');
    expect(headers['content-type']).toBe('application/json');
    const rawBody: unknown = init?.body;
    if (typeof rawBody !== 'string') {
      throw new Error('expected the Jev request body to be a string');
    }
    expect(rawBody).not.toContain(TEST_KEY);
    expect(rawBody).toContain('"questions"');
    expect(decision).toMatchObject({
      provider: 'jev',
      model: 'jev-test-1',
      selectedId: 'e7e5',
      confidence: 0.7,
      probabilities: { e7e5: 0.7, c7c5: 0.2 },
      inputTokens: 120,
    });
    expect(decision).not.toHaveProperty('outputTokens');
    expect(decision.latencyMs).toBeGreaterThanOrEqual(0);
    expect(decision.latencyMs).toBeLessThanOrEqual(120_000);
  });

  it('filters unknown probabilities and falls back to the requested model', async () => {
    const { state, legalMoves } = gameContext();
    const { fetchImpl } = recordingFetch(
      () =>
        new Response(
          JSON.stringify({
            answers: {
              move: {
                type: 'choice',
                choice: 'e7e5',
                probabilities: { e7e5: 0.6, unknown: 0.4 },
              },
            },
          }),
        ),
    );

    const decision = await decideWithJev({
      state,
      legalMoves,
      style: 'balanced',
      apiKey: TEST_KEY,
      model: 'jev-preview',
      fetchImpl,
    });
    expect(decision.model).toBe('jev-preview');
    expect(decision.probabilities).toEqual({ e7e5: 0.6 });
    expect(decision).not.toHaveProperty('confidence');
  });

  it('omits an empty filtered probability map and answers with no optional fields', async () => {
    const { state, legalMoves } = gameContext();
    const { fetchImpl } = recordingFetch(
      () =>
        new Response(
          JSON.stringify({
            answers: {
              move: { type: 'choice', choice: 'e7e5', probabilities: { unknown: 1 } },
            },
          }),
        ),
    );
    const decision = await decideWithJev({
      state,
      legalMoves,
      style: 'balanced',
      apiKey: TEST_KEY,
      fetchImpl,
    });
    expect(decision).not.toHaveProperty('probabilities');
    expect(decision).not.toHaveProperty('confidence');
    expect(decision).not.toHaveProperty('inputTokens');
  });

  it('refuses an empty key before making any request', async () => {
    const { state, legalMoves } = gameContext();
    let called = false;
    const fetchImpl = (() => {
      called = true;
      return Promise.resolve(new Response('{}'));
    }) as typeof fetch;

    await expectApiError(
      decideWithJev({ state, legalMoves, style: 'balanced', apiKey: '   ', fetchImpl }),
      'provider-not-configured',
      503,
    );
    expect(called).toBe(false);
  });

  it('fails closed when Jev names a move that was not offered', async () => {
    const { state, legalMoves } = gameContext();
    const { fetchImpl } = recordingFetch(
      () =>
        new Response(
          JSON.stringify({
            answers: { move: { type: 'choice', choice: 'e7e4' } },
          }),
        ),
    );
    const error = await expectApiError(
      decideWithJev({ state, legalMoves, style: 'balanced', apiKey: TEST_KEY, fetchImpl }),
      'invalid-provider-selection',
      502,
    );
    expect(error.message).toContain('not among the legal moves');
  });

  it.each([
    [401, 'forbidden', 403],
    [403, 'forbidden', 403],
    [429, 'rate-limited', 429],
    [404, 'provider-not-configured', 503],
    [405, 'provider-not-configured', 503],
    [500, 'provider-unavailable', 502],
    [503, 'provider-unavailable', 502],
    [400, 'provider-error', 502],
  ])(
    'maps HTTP %i to %s without exposing the provider body',
    async (status, code, mappedStatus) => {
      const { state, legalMoves } = gameContext();
      const { fetchImpl } = recordingFetch(
        () => new Response(`provider said Bearer ${TEST_KEY}`, { status }),
      );
      const error = await expectApiError(
        decideWithJev({ state, legalMoves, style: 'balanced', apiKey: TEST_KEY, fetchImpl }),
        code,
        mappedStatus,
      );
      expect(error.message).not.toContain(TEST_KEY);
      expect(error.message).not.toContain('provider said');
    },
  );

  it('maps a network failure without echoing its cause', async () => {
    const { state, legalMoves } = gameContext();
    const fetchImpl = (() =>
      Promise.reject(new TypeError(`could not connect with ${TEST_KEY}`))) as typeof fetch;
    const error = await expectApiError(
      decideWithJev({ state, legalMoves, style: 'balanced', apiKey: TEST_KEY, fetchImpl }),
      'provider-unavailable',
    );
    expect(error.kind).toBe('network');
    expect(error.retryable).toBe(true);
    expect(error.message).toContain('relay could not be reached');
    expect(error.message).not.toContain(TEST_KEY);
  });

  it('times out a request that never answers', async () => {
    const { state, legalMoves } = gameContext();
    const fetchImpl = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('The operation was aborted.', 'AbortError'));
        });
      })) as typeof fetch;
    const error = await expectApiError(
      decideWithJev({
        state,
        legalMoves,
        style: 'balanced',
        apiKey: TEST_KEY,
        fetchImpl,
        timeoutMs: 5,
      }),
      'provider-timeout',
    );
    expect(error.kind).toBe('timeout');
    expect(error.retryable).toBe(true);
    expect(error.message).toContain('did not answer in time');
  });

  it('maps a dropped response body to a network failure', async () => {
    const { state, legalMoves } = gameContext();
    const fetchImpl = recordingFetch(() =>
      responseStub({ text: () => Promise.reject(new TypeError('socket closed')) }),
    ).fetchImpl;
    const error = await expectApiError(
      decideWithJev({ state, legalMoves, style: 'balanced', apiKey: TEST_KEY, fetchImpl }),
      'provider-unavailable',
    );
    expect(error.kind).toBe('network');
    expect(error.message).toContain('connection dropped');
  });

  it('rejects a response that declares or delivers an oversized body', async () => {
    const { state, legalMoves } = gameContext();
    const declared = recordingFetch(() =>
      responseStub({
        headers: new Headers({ 'content-length': String(1024 * 1024 + 1) }),
      }),
    ).fetchImpl;
    expectApiCheck(
      await expectApiError(
        decideWithJev({
          state,
          legalMoves,
          style: 'balanced',
          apiKey: TEST_KEY,
          fetchImpl: declared,
        }),
        'provider-error',
        502,
      ),
      'response too large',
    );

    const delivered = recordingFetch(() =>
      responseStub({ text: () => Promise.resolve('x'.repeat(1024 * 1024 + 1)) }),
    ).fetchImpl;
    expectApiCheck(
      await expectApiError(
        decideWithJev({
          state,
          legalMoves,
          style: 'balanced',
          apiKey: TEST_KEY,
          fetchImpl: delivered,
        }),
        'provider-error',
        502,
      ),
      'response too large',
    );
  });

  it('rejects a response that is not JSON', async () => {
    const { state, legalMoves } = gameContext();
    const { fetchImpl } = recordingFetch(() => new Response('not json', { status: 200 }));
    const error = await expectApiError(
      decideWithJev({ state, legalMoves, style: 'balanced', apiKey: TEST_KEY, fetchImpl }),
      'provider-error',
      502,
    );
    expect(error.message).toContain('not JSON');
  });
});

function expectApiCheck(error: ApiError, text: string): void {
  expect(error.message).toContain(text);
  expect(error.message).toContain('could not be used');
}
