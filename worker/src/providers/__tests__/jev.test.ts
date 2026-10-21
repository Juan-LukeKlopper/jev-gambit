import { describe, expect, it } from 'vitest';
import { ProviderError } from '@jevs-gambit/contracts';
import { createJevAdapter, JEV_ENDPOINT } from '../jev.js';
import {
  JEV_MALFORMED_JSON_BODY,
  JEV_MALFORMED_RESPONSE,
  JEV_MISSING_ANSWER_RESPONSE,
  JEV_NO_DISTRIBUTION_RESPONSE,
  JEV_UNOFFERED_CHOICE_RESPONSE,
  JEV_VALID_RESPONSE,
} from '../fixtures/jev.js';
import { CANDIDATE_IDS, TEST_CANDIDATES, TEST_INPUT, TEST_POSITION } from '../fixtures/common.js';
import {
  asRecord,
  capturedBody,
  captureConsole,
  captureProviderError,
  createFetchStub,
  createJsonStub,
  createNeverSettlingStub,
  firstCall,
  jsonResponse,
  makeContext,
  textResponse,
  type FetchStub,
} from './helpers.js';

const API_KEY = 'ts_super-secret-value-0001';

function adapterWith(stub: FetchStub) {
  return createJevAdapter({ env: { TYPESAFE_API_KEY: API_KEY }, fetchImpl: stub.fetch });
}

describe('TypeSafe Jev adapter', () => {
  it('addresses the documented System One endpoint with a bearer credential', async () => {
    const stub = createJsonStub(200, JEV_VALID_RESPONSE);
    const adapter = adapterWith(stub);

    await adapter.decideMove(TEST_INPUT, makeContext('jev-latest'));

    const call = firstCall(stub);
    expect(call.url).toBe(JEV_ENDPOINT);
    expect(call.url).toBe('https://api.typesafe.ai/v1/systemone');
    expect(call.init.method).toBe('POST');
    expect(call.init.headers['Content-Type']).toBe('application/json');
    expect(call.init.headers.Authorization).toBe(`Bearer ${API_KEY}`);
  });

  it('offers exactly the server candidate set, keyed by move id', async () => {
    const stub = createJsonStub(200, JEV_VALID_RESPONSE);
    const adapter = adapterWith(stub);

    await adapter.decideMove(TEST_INPUT, makeContext('jev-latest'));

    const body = capturedBody(firstCall(stub));
    expect(body.model).toBe('jev-latest');

    const question = asRecord(asRecord(body.questions).move);
    expect(question.type).toBe('choice');
    expect(typeof question.instructions).toBe('string');

    const criteriaMap = asRecord(question.criteria);
    expect(Object.keys(criteriaMap)).toEqual([...CANDIDATE_IDS]);
    expect(Object.keys(criteriaMap)).toHaveLength(TEST_CANDIDATES.length);
    expect(criteriaMap.c7c5).toContain('pawn');
    expect(criteriaMap.c7c5).toContain('c7');
    expect(criteriaMap.c7c5).toContain('c5');
    expect(criteriaMap.g8f6).toContain('knight');
  });

  it('sends the board as a structured state object', async () => {
    const stub = createJsonStub(200, JEV_VALID_RESPONSE);
    const adapter = adapterWith(stub);

    await adapter.decideMove(TEST_INPUT, makeContext('jev-latest'));

    const payload = asRecord(capturedBody(firstCall(stub)).state);
    expect(payload.turn).toBe('black');
    expect(payload.board).toEqual([...TEST_POSITION.board]);
    expect(payload.fen).toBe(TEST_POSITION.fen);
  });

  it('parses a valid response into a normalised decision', async () => {
    const stub = createJsonStub(200, JEV_VALID_RESPONSE);
    const adapter = adapterWith(stub);

    const result = await adapter.decideMove(TEST_INPUT, makeContext('jev-latest'));

    expect(result.selectedId).toBe('c7c5');
    expect(result.probabilities).toEqual({ c7c5: 0.31, e7e5: 0.25, g8f6: 0.2 });
    expect(result.confidence).toBe(0.31);
    expect(result.model).toBe('jev-1.13.0');
    expect(result.provider).toBe('jev');
    expect(result.inputTokens).toBe(612);
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(CANDIDATE_IDS).toContain(result.selectedId);
  });

  it('records the model version that answered, not the requested alias', async () => {
    const stub = createJsonStub(200, JEV_VALID_RESPONSE);
    const adapter = adapterWith(stub);

    const result = await adapter.decideMove(TEST_INPUT, makeContext('jev-preview'));

    expect(result.model).toBe('jev-1.13.0');
  });

  it('degrades gracefully when the provider returns no distribution', async () => {
    const stub = createJsonStub(200, JEV_NO_DISTRIBUTION_RESPONSE);
    const adapter = adapterWith(stub);

    const result = await adapter.decideMove(TEST_INPUT, makeContext('jev-latest'));

    expect(result.selectedId).toBe('g8f6');
    expect(result.probabilities).toBeUndefined();
    expect(result.confidence).toBeUndefined();
  });

  it('fails closed when the provider selects a move that was not offered', async () => {
    const stub = createJsonStub(200, JEV_UNOFFERED_CHOICE_RESPONSE);
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('jev-latest')),
    );

    expect(error).toBeInstanceOf(ProviderError);
    expect(error.kind).toBe('invalid-selection');
    expect(error.provider).toBe('jev');
  });

  it('fails closed on a schema violation', async () => {
    const stub = createJsonStub(200, JEV_MALFORMED_RESPONSE);
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('jev-latest')),
    );

    expect(error.kind).toBe('malformed-response');
  });

  it('fails closed when the answer for the question is missing', async () => {
    const stub = createJsonStub(200, JEV_MISSING_ANSWER_RESPONSE);
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('jev-latest')),
    );

    expect(error.kind).toBe('malformed-response');
  });

  it('fails closed on a body that is not JSON', async () => {
    const stub = createFetchStub(() => Promise.resolve(textResponse(200, JEV_MALFORMED_JSON_BODY)));
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('jev-latest')),
    );

    expect(error.kind).toBe('malformed-response');
  });

  it('maps 401 to an authentication failure', async () => {
    const stub = createJsonStub(401, { error: 'unauthorized' });
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('jev-latest')),
    );

    expect(error.kind).toBe('authentication');
    expect(error.retryable).toBe(false);
  });

  it('maps 403 to an authentication failure', async () => {
    const stub = createJsonStub(403, { error: 'forbidden' });
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('jev-latest')),
    );

    expect(error.kind).toBe('authentication');
  });

  it('maps 429 to a retryable rate limit', async () => {
    const stub = createJsonStub(429, { error: 'slow down' });
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('jev-latest')),
    );

    expect(error.kind).toBe('rate-limited');
    expect(error.retryable).toBe(true);
  });

  it('maps 500 to a retryable outage', async () => {
    const stub = createJsonStub(500, { error: 'boom' });
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('jev-latest')),
    );

    expect(error.kind).toBe('unavailable');
    expect(error.retryable).toBe(true);
  });

  it('stops waiting when the provider does not answer', async () => {
    const stub = createNeverSettlingStub();
    const adapter = adapterWith(stub);

    const startedAt = Date.now();
    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('jev-latest', { timeoutMs: 25 })),
    );
    const elapsed = Date.now() - startedAt;

    expect(error.kind).toBe('timeout');
    expect(elapsed).toBeLessThan(2_000);
    expect(firstCall(stub).init.signal.aborted).toBe(true);
  });

  it('reports a missing credential as not configured', async () => {
    const adapter = createJevAdapter({ env: {} });

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('jev-latest')),
    );

    expect(error.kind).toBe('not-configured');
  });

  it('prefers a visitor credential over the application credential', async () => {
    const stub = createJsonStub(200, JEV_VALID_RESPONSE);
    const adapter = adapterWith(stub);

    await adapter.decideMove(
      TEST_INPUT,
      makeContext('jev-latest', { credential: { provider: 'jev', apiKey: 'visitor-key-123456' } }),
    );

    expect(firstCall(stub).init.headers.Authorization).toBe('Bearer visitor-key-123456');
  });

  it('refuses a model outside the allowlist', async () => {
    const stub = createJsonStub(200, JEV_VALID_RESPONSE);
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('jev-turbo')),
    );

    expect(error.kind).toBe('unknown');
    expect(stub.calls).toHaveLength(0);
  });

  it('never leaks the credential into logs or error messages', async () => {
    const stub = createJsonStub(200, JEV_VALID_RESPONSE);
    const adapter = adapterWith(stub);
    const consoleCapture = captureConsole();

    try {
      await adapter.decideMove(TEST_INPUT, makeContext('jev-latest'));
      const failure = createJsonStub(500, { error: 'boom' });
      const failing = adapterWith(failure);
      const error = await captureProviderError(
        failing.decideMove(TEST_INPUT, makeContext('jev-latest')),
      );

      expect(consoleCapture.output()).not.toContain(API_KEY);
      expect(error.message).not.toContain(API_KEY);
      expect(firstCall(stub).init.headers.Authorization).toBe(`Bearer ${API_KEY}`);
    } finally {
      consoleCapture.restore();
    }
  });

  it('does not include a response body in the error message', async () => {
    const body = { error: 'boom', echoed: 'Bearer ts_super-secret-value-0001' };
    const stub = createFetchStub(() => Promise.resolve(jsonResponse(500, body)));
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('jev-latest')),
    );

    expect(error.message).not.toContain(API_KEY);
    expect(error.message).not.toContain('echoed');
  });
});
