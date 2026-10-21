/**
 * The trust boundary: what the server accepts, and what it refuses before
 * any application logic runs.
 *
 * The body limit, the content type, the JSON shape and the strict schemas
 * are the first line of defence: a request that fails one of them never
 * reaches the rules engine, never reaches a Durable Object and never reaches
 * a provider.
 */

import { MAX_REQUEST_BYTES, providerIdSchema } from '@jevs-gambit/contracts';
import { describe, expect, it } from 'vitest';

import {
  callApi,
  createGame,
  expectErrorBody,
  expectErrorBodyWith,
  jsonRequest,
  newIdempotencyKey,
  readGameStateOk,
  sessionOf,
} from '../integration/support/api.js';
import { withProviderTelemetry } from '../integration/support/telemetry.js';

describe('the request body', () => {
  it('is refused when it is larger than the limit', async () => {
    const body = JSON.stringify({
      provider: 'mock',
      humanColor: 'white',
      padding: 'x'.repeat(MAX_REQUEST_BYTES + 1024),
    });
    expect(new TextEncoder().encode(body).byteLength).toBeGreaterThan(MAX_REQUEST_BYTES);

    const response = await callApi('/api/game', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    expectErrorBody(response, 'payload-too-large', 413);
  });

  it('is accepted when it is within the limit', async () => {
    const body = JSON.stringify({
      provider: 'mock',
      humanColor: 'white',
      padding: 'x'.repeat(1024),
    });
    expect(new TextEncoder().encode(body).byteLength).toBeLessThan(MAX_REQUEST_BYTES);

    const response = await callApi('/api/game', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    // The body is not too large; it is rejected for a different reason (the
    // padding field is not part of the contract), and that reason is not a
    // size error.
    expect(response.status).not.toBe(413);
    expectErrorBody(response, 'bad-request', 400);
  });

  it('is refused when the content type is not JSON', async () => {
    const response = await callApi('/api/game', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify({ provider: 'mock', humanColor: 'white' }),
    });
    expectErrorBody(response, 'unsupported-media-type', 415);
  });

  it('is refused when the body is not JSON at all', async () => {
    const response = await callApi('/api/game', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"provider": "mock", ',
    });
    expectErrorBody(response, 'bad-request', 400);
  });
});

describe('the route', () => {
  it('is refused when the path does not exist', async () => {
    const response = await callApi('/api/does-not-exist');
    expectErrorBody(response, 'not-found', 404);
  });

  it('is refused when the method is wrong', async () => {
    // The contract has no "method not allowed" code, so the server has to
    // answer with one of the codes it does define; what matters is that the
    // request is refused rather than served.
    const readMove = await callApi('/api/move');
    expect([400, 404, 405]).toContain(readMove.status);
    expectErrorBodyWith(readMove, ['bad-request', 'not-found'], [400, 404, 405]);

    const deleteGame = await callApi('/api/game', { method: 'DELETE' });
    expect([400, 404, 405]).toContain(deleteGame.status);
    expectErrorBodyWith(deleteGame, ['bad-request', 'not-found'], [400, 404, 405]);
  });
});

describe('the request shape', () => {
  it('is refused when a request carries a field the contract does not define', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const response = await callApi(
      '/api/move',
      jsonRequest('POST', {
        gameId: session.gameId,
        branchId: session.branchId,
        sessionToken: session.sessionToken,
        move: { from: 'e2', to: 'e4' },
        idempotencyKey: newIdempotencyKey(),
        // Not part of the contract.
        position: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      }),
    );
    expectErrorBody(response, 'bad-request', 400);

    // Nothing happened.
    const state = await readGameStateOk(session);
    expect(state.ply).toBe(0);
  });

  it('cannot be told where to send the request', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const attempt = await withProviderTelemetry(async () =>
      callApi(
        '/api/move',
        jsonRequest('POST', {
          gameId: session.gameId,
          branchId: session.branchId,
          sessionToken: session.sessionToken,
          move: { from: 'e2', to: 'e4' },
          idempotencyKey: newIdempotencyKey(),
          upstreamUrl: 'https://evil.example/collect',
        }),
      ),
    );

    expectErrorBody(attempt.value, 'bad-request', 400);
    expect(attempt.telemetry.providerCalls).toBe(0);

    const state = await readGameStateOk(session);
    expect(state.ply).toBe(0);
  });

  it('cannot name a provider outside the allowlist', async () => {
    const response = await callApi(
      '/api/game',
      jsonRequest('POST', {
        provider: 'https://evil.example/collect',
        humanColor: 'white',
      }),
    );
    expectErrorBody(response, 'bad-request', 400);
  });

  it('has no way to express an upstream URL at all', () => {
    // The provider is an enum, not a free string: there is no value that
    // could carry a URL, a model endpoint or a hostname.
    for (const option of providerIdSchema.options) {
      expect(option).not.toContain('://');
      expect(option).not.toContain('/');
      expect(option).not.toContain('.');
    }
    expect([...providerIdSchema.options].sort()).toEqual(['clef', 'jev', 'mock', 'openai']);
  });
});

describe('a move that is not one the contract describes', () => {
  it('is refused before it can reach the rules engine', async () => {
    const created = await createGame({ provider: 'mock' });
    const session = sessionOf(created);

    const response = await callApi(
      '/api/move',
      jsonRequest('POST', {
        gameId: session.gameId,
        branchId: session.branchId,
        sessionToken: session.sessionToken,
        move: {
          from: 'e2',
          to: 'e4',
          // Not part of the contract's move.
          san: 'e4',
        },
        idempotencyKey: newIdempotencyKey(),
      }),
    );
    expectErrorBody(response, 'bad-request', 400);
  });
});
