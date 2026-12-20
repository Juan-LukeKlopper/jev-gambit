import { describe, expect, it } from 'vitest';
import { ProviderError } from '@jevs-gambit/contracts';
import { buildClefUrl, createClefAdapter } from '../clef.js';
import {
  CLEF_AUTH_ERROR_RESPONSE,
  CLEF_BARE_RESPONSE,
  CLEF_ERROR_RESPONSE,
  CLEF_MALFORMED_JSON_BODY,
  CLEF_MALFORMED_RESPONSE,
  CLEF_UNOFFERED_CHOICE_RESPONSE,
  CLEF_VALID_RESPONSE,
} from '../fixtures/clef.js';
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

const API_TOKEN = 'cf_super-secret-token-0001';
const ACCOUNT_ID = 'acct-0123456789';

function adapterWith(stub: FetchStub) {
  return createClefAdapter({
    env: { CLOUDFLARE_API_TOKEN: API_TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT_ID },
    fetchImpl: stub.fetch,
  });
}

describe('Cloudflare Clef adapter', () => {
  it('addresses the account-scoped Workers AI endpoint with a bearer token', async () => {
    const stub = createJsonStub(200, CLEF_VALID_RESPONSE);
    const adapter = adapterWith(stub);

    await adapter.decideMove(TEST_INPUT, makeContext('clef-flash'));

    const call = firstCall(stub);
    expect(call.url).toBe(
      'https://api.cloudflare.com/client/v4/accounts/acct-0123456789/ai/run/@cf/cloudflare/clef-flash',
    );
    expect(call.init.method).toBe('POST');
    expect(call.init.headers['Content-Type']).toBe('application/json');
    expect(call.init.headers.Authorization).toBe(`Bearer ${API_TOKEN}`);
  });

  it('escapes the account id in the URL', () => {
    expect(buildClefUrl('acct/with space', 'clef-flash')).toBe(
      'https://api.cloudflare.com/client/v4/accounts/acct%2Fwith%20space/ai/run/@cf/cloudflare/clef-flash',
    );
  });

  it('offers exactly the server candidate set, keyed by move id', async () => {
    const stub = createJsonStub(200, CLEF_VALID_RESPONSE);
    const adapter = adapterWith(stub);

    await adapter.decideMove(TEST_INPUT, makeContext('clef-flash'));

    const body = capturedBody(firstCall(stub));
    expect(body.model).toBe('clef-flash');

    const question = asRecord(asRecord(body.questions).move);
    expect(question.type).toBe('choice');

    const criteriaMap = asRecord(question.criteria);
    expect(Object.keys(criteriaMap)).toEqual([...CANDIDATE_IDS]);
    expect(Object.keys(criteriaMap)).toHaveLength(TEST_CANDIDATES.length);

    const payload = asRecord(body.state);
    expect(payload.board).toEqual([...TEST_POSITION.board]);
  });

  it('uses the shared style-aware instructions with its string criteria', async () => {
    const stub = createJsonStub(200, CLEF_VALID_RESPONSE);
    const adapter = adapterWith(stub);

    await adapter.decideMove({ ...TEST_INPUT, style: 'defensive' }, makeContext('clef-flash'));

    const question = asRecord(asRecord(capturedBody(firstCall(stub)).questions).move);
    expect(question.instructions).toBe(
      'Which legal chess move is the safest and most defensive for Black?',
    );
    const criteriaMap = asRecord(question.criteria);
    expect(criteriaMap.c7c5).toBe('c5 - pawn from c7 to c5');
  });

  it('unwraps the REST envelope', async () => {
    const stub = createJsonStub(200, CLEF_VALID_RESPONSE);
    const adapter = adapterWith(stub);

    const result = await adapter.decideMove(TEST_INPUT, makeContext('clef-flash'));

    expect(result.selectedId).toBe('c7c5');
    expect(result.probabilities).toEqual({ c7c5: 0.31, e7e5: 0.25, g8f6: 0.2 });
    expect(result.confidence).toBe(0.31);
    expect(result.model).toBe('clef-flash');
    expect(result.provider).toBe('clef');
    expect(result.inputTokens).toBe(480);
  });

  it('accepts a model output that arrives without the envelope', async () => {
    const stub = createJsonStub(200, CLEF_BARE_RESPONSE);
    const adapter = adapterWith(stub);

    const result = await adapter.decideMove(TEST_INPUT, makeContext('clef-flash'));

    expect(result.selectedId).toBe('c7c5');
    expect(result.model).toBe('clef-flash');
  });

  it('fails closed when the provider selects a move that was not offered', async () => {
    const stub = createJsonStub(200, CLEF_UNOFFERED_CHOICE_RESPONSE);
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('clef-flash')),
    );

    expect(error).toBeInstanceOf(ProviderError);
    expect(error.kind).toBe('invalid-selection');
  });

  it('fails closed on a schema violation', async () => {
    const stub = createJsonStub(200, CLEF_MALFORMED_RESPONSE);
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('clef-flash')),
    );

    expect(error.kind).toBe('malformed-response');
  });

  it('fails closed on a body that is not JSON', async () => {
    const stub = createFetchStub(() =>
      Promise.resolve(textResponse(200, CLEF_MALFORMED_JSON_BODY)),
    );
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('clef-flash')),
    );

    expect(error.kind).toBe('malformed-response');
  });

  it('surfaces an authentication error envelope as a typed error', async () => {
    const stub = createJsonStub(200, CLEF_AUTH_ERROR_RESPONSE);
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('clef-flash')),
    );

    expect(error.kind).toBe('authentication');
  });

  it('surfaces a generic error envelope as a typed error', async () => {
    const stub = createJsonStub(200, CLEF_ERROR_RESPONSE);
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('clef-flash')),
    );

    expect(error.kind).toBe('unavailable');
  });

  it('maps 429 to a retryable rate limit', async () => {
    const stub = createJsonStub(429, { errors: [{ code: 10000 }] });
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('clef-flash')),
    );

    expect(error.kind).toBe('rate-limited');
    expect(error.retryable).toBe(true);
  });

  it('maps 500 to a retryable outage', async () => {
    const stub = createJsonStub(500, { errors: [{ code: 7000 }] });
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('clef-flash')),
    );

    expect(error.kind).toBe('unavailable');
    expect(error.retryable).toBe(true);
  });

  it('stops waiting when the provider does not answer', async () => {
    const stub = createNeverSettlingStub();
    const adapter = adapterWith(stub);

    const startedAt = Date.now();
    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('clef-flash', { timeoutMs: 25 })),
    );
    const elapsed = Date.now() - startedAt;

    expect(error.kind).toBe('timeout');
    expect(elapsed).toBeLessThan(2_000);
    expect(firstCall(stub).init.signal.aborted).toBe(true);
  });

  it('reports a missing account id as not configured', async () => {
    const adapter = createClefAdapter({ env: { CLOUDFLARE_API_TOKEN: API_TOKEN } });

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('clef-flash')),
    );

    expect(error.kind).toBe('not-configured');
  });

  it('prefers a visitor credential, including its account id', async () => {
    const stub = createJsonStub(200, CLEF_VALID_RESPONSE);
    const adapter = adapterWith(stub);

    await adapter.decideMove(
      TEST_INPUT,
      makeContext('clef-flash', {
        credential: { provider: 'clef', apiKey: 'visitor-token-123456', accountId: 'acct-visitor' },
      }),
    );

    const call = firstCall(stub);
    expect(call.init.headers.Authorization).toBe('Bearer visitor-token-123456');
    expect(call.url).toContain('/accounts/acct-visitor/');
  });

  it('never leaks the credential into logs or error messages', async () => {
    const stub = createJsonStub(200, CLEF_VALID_RESPONSE);
    const adapter = adapterWith(stub);
    const consoleCapture = captureConsole();

    try {
      await adapter.decideMove(TEST_INPUT, makeContext('clef-flash'));
      const failure = createJsonStub(500, { errors: [{ code: 7000 }] });
      const failing = adapterWith(failure);
      const error = await captureProviderError(
        failing.decideMove(TEST_INPUT, makeContext('clef-flash')),
      );

      expect(consoleCapture.output()).not.toContain(API_TOKEN);
      expect(error.message).not.toContain(API_TOKEN);
    } finally {
      consoleCapture.restore();
    }
  });

  it('does not include the provider error body in the error message', async () => {
    const stub = createFetchStub(() =>
      Promise.resolve(
        jsonResponse(200, { success: false, errors: [{ code: 7000, message: API_TOKEN }] }),
      ),
    );
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('clef-flash')),
    );

    expect(error.message).not.toContain(API_TOKEN);
  });
});
