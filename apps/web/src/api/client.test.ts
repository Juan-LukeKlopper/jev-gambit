/**
 * The API client: request shape, response validation and failure handling.
 *
 * The `fetch` implementation is replaced in every test, so no test ever
 * touches a network.
 */

import { CONTRACT_VERSION } from '@jevs-gambit/contracts';
import { describe, expect, it, vi } from 'vitest';

import { ApiClient, newIdempotencyKey, normaliseBaseUrl } from './client.js';
import { describeApiError, isApiError } from './errors.js';
import type { ApiError } from './errors.js';

const CREATE_RESPONSE = {
  contractVersion: CONTRACT_VERSION,
  gameId: 'game-1',
  branchId: 'main',
  sessionToken: 'a-session-token-that-is-long-enough',
  provider: 'jev',
  style: 'balanced',
  humanColor: 'white',
  fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  turn: 'white',
  legalMoves: [{ id: 'e2e4', san: 'e4', from: 'e2', to: 'e4', piece: 'p' }],
  status: { over: false, claimable: { threefoldRepetition: false, fiftyMoveRule: false } },
};

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

type FetchMock = ReturnType<typeof vi.fn<FetchLike>>;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function firstCall(mock: FetchMock): { url: string; init: RequestInit | undefined } {
  const call = mock.mock.calls[0];
  if (call === undefined) {
    throw new Error('the client did not call fetch');
  }
  const target = call[0];
  const url =
    typeof target === 'string' ? target : target instanceof URL ? target.href : target.url;
  return { url, init: call[1] };
}

function bodyOf(init: RequestInit | undefined): Record<string, unknown> {
  const body = init?.body;
  const text = typeof body === 'string' ? body : '';
  return JSON.parse(text) as Record<string, unknown>;
}

describe('normaliseBaseUrl', () => {
  it('treats an empty base URL as the same origin', () => {
    expect(normaliseBaseUrl('')).toBe('');
    expect(normaliseBaseUrl('  ')).toBe('');
    expect(normaliseBaseUrl('/')).toBe('');
  });

  it('drops a trailing slash', () => {
    expect(normaliseBaseUrl('https://example.test/')).toBe('https://example.test');
    expect(normaliseBaseUrl('https://example.test/api')).toBe('https://example.test/api');
  });
});

describe('ApiClient.createGame', () => {
  it('sends the request and returns the validated response', async () => {
    const mock = vi.fn<FetchLike>(() => Promise.resolve(jsonResponse(CREATE_RESPONSE)));
    const client = new ApiClient({ fetchImpl: mock });

    const response = await client.createGame({ provider: 'jev', humanColor: 'white' });

    expect(response.gameId).toBe('game-1');
    expect(response.legalMoves[0]?.id).toBe('e2e4');

    const call = firstCall(mock);
    expect(call.url).toBe('/api/game');
    expect(call.init?.method).toBe('POST');
    expect(bodyOf(call.init)).toEqual({ provider: 'jev', humanColor: 'white' });
  });

  it('sends the requested play style', async () => {
    const mock = vi.fn<FetchLike>(() => Promise.resolve(jsonResponse(CREATE_RESPONSE)));
    const client = new ApiClient({ fetchImpl: mock });

    await client.createGame({ provider: 'jev', humanColor: 'black', style: 'aggressive' });

    expect(bodyOf(firstCall(mock).init)).toEqual({
      provider: 'jev',
      humanColor: 'black',
      style: 'aggressive',
    });
  });

  it('refuses a response that does not match the contract', async () => {
    const broken = { ...CREATE_RESPONSE, turn: 'purple' };
    const mock = vi.fn<FetchLike>(() => Promise.resolve(jsonResponse(broken)));
    const client = new ApiClient({ fetchImpl: mock });

    await expect(client.createGame({ provider: 'jev' })).rejects.toMatchObject({
      kind: 'invalid-response',
    });
  });

  it('reports a structured server error', async () => {
    const errorBody = {
      contractVersion: CONTRACT_VERSION,
      error: {
        code: 'provider-unavailable',
        message: 'No provider is configured.',
        requestId: 'req-7',
      },
    };
    const mock = vi.fn<FetchLike>(() => Promise.resolve(jsonResponse(errorBody, 503)));
    const client = new ApiClient({ fetchImpl: mock });

    const failure = await client.createGame({ provider: 'jev' }).catch((error: unknown) => error);

    expect(isApiError(failure)).toBe(true);
    const apiError = failure as ApiError;
    expect(apiError.kind).toBe('http');
    expect(apiError.code).toBe('provider-unavailable');
    expect(apiError.status).toBe(503);
    expect(apiError.requestId).toBe('req-7');
    expect(describeApiError(apiError)).toContain('req-7');
  });

  it('reports an error status without a structured body', async () => {
    const mock = vi.fn<FetchLike>(() => Promise.resolve(new Response('nope', { status: 500 })));
    const client = new ApiClient({ fetchImpl: mock });

    const failure = await client.createGame({ provider: 'jev' }).catch((error: unknown) => error);
    const apiError = failure as ApiError;

    expect(apiError.kind).toBe('http');
    expect(apiError.status).toBe(500);
    expect(apiError.retryable).toBe(true);
  });

  it('reports a network failure', async () => {
    const mock = vi.fn<FetchLike>(() => Promise.reject(new TypeError('Failed to fetch')));
    const client = new ApiClient({ fetchImpl: mock });

    const failure = await client.createGame({ provider: 'jev' }).catch((error: unknown) => error);
    const apiError = failure as ApiError;

    expect(apiError.kind).toBe('network');
    expect(apiError.retryable).toBe(true);
    expect(describeApiError(apiError)).toBe('The server could not be reached.');
  });

  it('reports a timeout', async () => {
    const mock = vi.fn<FetchLike>(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
    );
    const client = new ApiClient({ fetchImpl: mock, timeoutMs: 10 });

    const failure = await client.createGame({ provider: 'jev' }).catch((error: unknown) => error);
    const apiError = failure as ApiError;

    expect(apiError.kind).toBe('timeout');
    expect(apiError.retryable).toBe(true);
  });
});

describe('ApiClient.submitMove', () => {
  const MOVE_RESPONSE = {
    contractVersion: CONTRACT_VERSION,
    gameId: 'game-1',
    branchId: 'main',
    sessionToken: 'a-session-token-that-is-long-enough',
    style: 'balanced',
    ply: 1,
    fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1',
    turn: 'black',
    history: [{ id: 'e2e4', san: 'e4', from: 'e2', to: 'e4' }],
    legalMoves: [{ id: 'e7e5', san: 'e5', from: 'e7', to: 'e5', piece: 'p' }],
    humanMove: { id: 'e2e4', san: 'e4', from: 'e2', to: 'e4' },
    modelMove: null,
    decision: null,
    alternatives: [],
    status: { over: false, claimable: { threefoldRepetition: false, fiftyMoveRule: false } },
    timing: { decisionMs: 0, totalMs: 12 },
  };

  it('sends the move with its idempotency key', async () => {
    const mock = vi.fn<FetchLike>(() => Promise.resolve(jsonResponse(MOVE_RESPONSE)));
    const client = new ApiClient({ fetchImpl: mock });

    const response = await client.submitMove({
      gameId: 'game-1',
      branchId: 'main',
      sessionToken: 'a-session-token-that-is-long-enough',
      move: { from: 'e2', to: 'e4' },
      idempotencyKey: 'key-0001',
    });

    expect(response.humanMove.san).toBe('e4');

    const call = firstCall(mock);
    expect(call.url).toBe('/api/move');
    expect(bodyOf(call.init).idempotencyKey).toBe('key-0001');
    expect(bodyOf(call.init).move).toEqual({ from: 'e2', to: 'e4' });
  });

  it('sends the promotion piece when there is one', async () => {
    const mock = vi.fn<FetchLike>(() => Promise.resolve(jsonResponse(MOVE_RESPONSE)));
    const client = new ApiClient({ fetchImpl: mock });

    await client.submitMove({
      gameId: 'game-1',
      branchId: 'main',
      sessionToken: 'a-session-token-that-is-long-enough',
      move: { from: 'e7', to: 'e8', promotion: 'q' },
      idempotencyKey: 'key-0002',
    });

    expect(bodyOf(firstCall(mock).init).move).toEqual({ from: 'e7', to: 'e8', promotion: 'q' });
  });
});

describe('ApiClient.gameState', () => {
  const TOKEN = 'a-session-token-that-is-long-enough';

  function stateResponse(): Response {
    return jsonResponse({
      contractVersion: CONTRACT_VERSION,
      gameId: 'game-1',
      branchId: 'main',
      sessionToken: TOKEN,
      style: 'balanced',
      ply: 0,
      fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      turn: 'white',
      history: [],
      legalMoves: [],
      status: { over: false },
    });
  }

  it('asks for the state of a game with the token in the Authorization header', async () => {
    const mock = vi.fn<FetchLike>(() => Promise.resolve(stateResponse()));
    const client = new ApiClient({ fetchImpl: mock });

    await client.gameState({
      gameId: 'game-1',
      branchId: 'main',
      sessionToken: TOKEN,
    });

    const call = firstCall(mock);
    expect(call.url).toContain('/api/game?');
    expect(call.url).toContain('gameId=game-1');
    expect(call.url).toContain('branchId=main');
    expect(call.init?.method).toBe('GET');
    expect(call.init?.body).toBeUndefined();

    // ADR-012: the credential rides in the header.
    const headers = new Headers(call.init?.headers);
    expect(headers.get('authorization')).toBe(`Bearer ${TOKEN}`);
  });

  it('never builds a URL that contains the session token', async () => {
    // The URL is the surface browser history, proxies and analytics keep
    // copies of. No path, query string or encoded fragment of it may name the
    // credential, whatever the encoding.
    const mock = vi.fn<FetchLike>(() => Promise.resolve(stateResponse()));
    const client = new ApiClient({ fetchImpl: mock });

    await client.gameState({
      gameId: 'game-1',
      branchId: 'main',
      sessionToken: TOKEN,
    });

    const url = firstCall(mock).url;
    expect(url).not.toContain(TOKEN);
    const encoded = encodeURIComponent(TOKEN);
    expect(url).not.toContain(encoded);
    expect(url).not.toContain(btoa(TOKEN).replace(/[+/=]/g, ''));
  });
});

describe('newIdempotencyKey', () => {
  it('produces a key the contract accepts', () => {
    const key = newIdempotencyKey();
    expect(key.length).toBeGreaterThanOrEqual(8);
    expect(key.length).toBeLessThanOrEqual(128);
    expect(newIdempotencyKey()).not.toBe(key);
  });
});
