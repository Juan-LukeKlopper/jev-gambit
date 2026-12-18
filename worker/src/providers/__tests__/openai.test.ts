import { describe, expect, it } from 'vitest';
import { ProviderError } from '@jevs-gambit/contracts';
import { createOpenAiAdapter, OPENAI_ENDPOINT } from '../openai.js';
import {
  OPENAI_INVALID_PROBABILITY_RESPONSE,
  OPENAI_MALFORMED_JSON_BODY,
  OPENAI_MISSING_ANSWER_RESPONSE,
  OPENAI_OBJECT_CHOICE_RESPONSE,
  OPENAI_REFUSAL_RESPONSE,
  OPENAI_UNOFFERED_CHOICE_RESPONSE,
  OPENAI_VALID_RESPONSE,
} from '../fixtures/openai.js';
import { CANDIDATE_IDS, TEST_CANDIDATES, TEST_INPUT, TEST_POSITION } from '../fixtures/common.js';
import {
  asArray,
  asRecord,
  capturedBody,
  captureConsole,
  captureProviderError,
  createFetchStub,
  createJsonStub,
  createNeverSettlingStub,
  firstCall,
  makeContext,
  textResponse,
  type FetchStub,
} from './helpers.js';

const API_KEY = 'sk-super-secret-value-0001';

function adapterWith(stub: FetchStub) {
  return createOpenAiAdapter({ env: { OPENAI_API_KEY: API_KEY }, fetchImpl: stub.fetch });
}

describe('OpenAI Decisions adapter', () => {
  it('addresses the Decisions endpoint with a bearer credential', async () => {
    const stub = createJsonStub(200, OPENAI_VALID_RESPONSE);
    const adapter = adapterWith(stub);

    await adapter.decideMove(TEST_INPUT, makeContext('gpt-6-luna'));

    const call = firstCall(stub);
    expect(call.url).toBe(OPENAI_ENDPOINT);
    expect(call.url).toBe('https://api.openai.com/v1/decisions');
    expect(call.init.method).toBe('POST');
    expect(call.init.headers['Content-Type']).toBe('application/json');
    expect(call.init.headers.Authorization).toBe(`Bearer ${API_KEY}`);
  });

  it('asks one choice question whose options are exactly the candidate set', async () => {
    const stub = createJsonStub(200, OPENAI_VALID_RESPONSE);
    const adapter = adapterWith(stub);

    await adapter.decideMove(TEST_INPUT, makeContext('gpt-6-luna'));

    const body = capturedBody(firstCall(stub));
    expect(body.model).toBe('gpt-6-luna');
    expect(typeof body.input).toBe('string');
    expect(String(body.input)).toContain('Side to move: black');

    const questions = asArray(body.questions);
    expect(questions).toHaveLength(1);

    const record = asRecord(questions[0]);
    expect(record.type).toBe('choice');
    expect(record.name).toBe('move');
    expect(typeof record.instructions).toBe('string');

    const choices = asArray(record.choices);
    expect(choices).toHaveLength(TEST_CANDIDATES.length);

    const values = choices.map((choice) => {
      const entry = asRecord(choice);
      expect(typeof entry.description).toBe('string');
      return entry.value;
    });
    expect(values).toEqual([...CANDIDATE_IDS]);
  });

  it('uses the shared style-aware instructions with string choice descriptions', async () => {
    const stub = createJsonStub(200, OPENAI_VALID_RESPONSE);
    const adapter = adapterWith(stub);

    await adapter.decideMove({ ...TEST_INPUT, style: 'aggressive' }, makeContext('gpt-6-luna'));

    const questions = asArray(capturedBody(firstCall(stub)).questions);
    const record = asRecord(questions[0]);
    expect(record.instructions).toBe(
      'Which legal chess move is the strongest attacking move for Black?',
    );
    const choices = asArray(record.choices);
    expect(asRecord(choices[0]).description).toBe('c5 — pawn from c7 to c5');
  });

  it('parses a valid response, normalising the probability array into a record', async () => {
    const stub = createJsonStub(200, OPENAI_VALID_RESPONSE);
    const adapter = adapterWith(stub);

    const result = await adapter.decideMove(TEST_INPUT, makeContext('gpt-6-luna'));

    expect(result.selectedId).toBe('c7c5');
    expect(result.probabilities).toEqual({ c7c5: 0.31, e7e5: 0.25, g8f6: 0.2 });
    expect(result.confidence).toBe(0.31);
    expect(result.model).toBe('gpt-6-luna');
    expect(result.provider).toBe('openai');
    expect(result.inputTokens).toBe(640);
    expect(CANDIDATE_IDS).toContain(result.selectedId);
  });

  it('fails closed when the provider selects a move that was not offered', async () => {
    const stub = createJsonStub(200, OPENAI_UNOFFERED_CHOICE_RESPONSE);
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('gpt-6-luna')),
    );

    expect(error).toBeInstanceOf(ProviderError);
    expect(error.kind).toBe('invalid-selection');
  });

  it('turns a refusal into a typed error rather than a move', async () => {
    const stub = createJsonStub(200, OPENAI_REFUSAL_RESPONSE);
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('gpt-6-luna')),
    );

    expect(error).toBeInstanceOf(ProviderError);
    expect(error.kind).toBe('unknown');
    expect(error.message).toContain('refused');
  });

  it('fails closed when the choice is wrapped in an object', async () => {
    const stub = createJsonStub(200, OPENAI_OBJECT_CHOICE_RESPONSE);
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('gpt-6-luna')),
    );

    expect(error.kind).toBe('malformed-response');
  });

  it('fails closed when no answer matches the question', async () => {
    const stub = createJsonStub(200, OPENAI_MISSING_ANSWER_RESPONSE);
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('gpt-6-luna')),
    );

    expect(error.kind).toBe('malformed-response');
  });

  it('fails closed when a probability is outside the unit interval', async () => {
    const stub = createJsonStub(200, OPENAI_INVALID_PROBABILITY_RESPONSE);
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('gpt-6-luna')),
    );

    expect(error.kind).toBe('malformed-response');
  });

  it('fails closed on a body that is not JSON', async () => {
    const stub = createFetchStub(() =>
      Promise.resolve(textResponse(200, OPENAI_MALFORMED_JSON_BODY)),
    );
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('gpt-6-luna')),
    );

    expect(error.kind).toBe('malformed-response');
  });

  it('maps 401 to an authentication failure', async () => {
    const stub = createJsonStub(401, { error: { message: 'invalid api key' } });
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('gpt-6-luna')),
    );

    expect(error.kind).toBe('authentication');
  });

  it('maps 429 to a retryable rate limit', async () => {
    const stub = createJsonStub(429, { error: { message: 'rate limited' } });
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('gpt-6-luna')),
    );

    expect(error.kind).toBe('rate-limited');
    expect(error.retryable).toBe(true);
  });

  it('maps 500 to a retryable outage', async () => {
    const stub = createJsonStub(500, { error: { message: 'server error' } });
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('gpt-6-luna')),
    );

    expect(error.kind).toBe('unavailable');
    expect(error.retryable).toBe(true);
  });

  it('stops waiting when the provider does not answer', async () => {
    const stub = createNeverSettlingStub();
    const adapter = adapterWith(stub);

    const startedAt = Date.now();
    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('gpt-6-luna', { timeoutMs: 25 })),
    );
    const elapsed = Date.now() - startedAt;

    expect(error.kind).toBe('timeout');
    expect(elapsed).toBeLessThan(2_000);
    expect(firstCall(stub).init.signal.aborted).toBe(true);
  });

  it('reports a missing credential as not configured', async () => {
    const adapter = createOpenAiAdapter({ env: {} });

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('gpt-6-luna')),
    );

    expect(error.kind).toBe('not-configured');
  });

  it('prefers a visitor credential over the application credential', async () => {
    const stub = createJsonStub(200, OPENAI_VALID_RESPONSE);
    const adapter = adapterWith(stub);

    await adapter.decideMove(
      TEST_INPUT,
      makeContext('gpt-6-luna', {
        credential: { provider: 'openai', apiKey: 'visitor-key-123456' },
      }),
    );

    expect(firstCall(stub).init.headers.Authorization).toBe('Bearer visitor-key-123456');
  });

  it('refuses a model outside the allowlist', async () => {
    const stub = createJsonStub(200, OPENAI_VALID_RESPONSE);
    const adapter = adapterWith(stub);

    const error = await captureProviderError(
      adapter.decideMove(TEST_INPUT, makeContext('gpt-6-turbo')),
    );

    expect(error.kind).toBe('unknown');
    expect(stub.calls).toHaveLength(0);
  });

  it('never leaks the credential into logs or error messages', async () => {
    const stub = createJsonStub(200, OPENAI_VALID_RESPONSE);
    const adapter = adapterWith(stub);
    const consoleCapture = captureConsole();

    try {
      await adapter.decideMove(TEST_INPUT, makeContext('gpt-6-luna'));
      const failure = createJsonStub(500, { error: { message: 'server error' } });
      const failing = adapterWith(failure);
      const error = await captureProviderError(
        failing.decideMove(TEST_INPUT, makeContext('gpt-6-luna')),
      );

      expect(consoleCapture.output()).not.toContain(API_KEY);
      expect(error.message).not.toContain(API_KEY);
    } finally {
      consoleCapture.restore();
    }
  });

  it('renders the position as text for the model', async () => {
    const stub = createJsonStub(200, OPENAI_VALID_RESPONSE);
    const adapter = adapterWith(stub);

    await adapter.decideMove(TEST_INPUT, makeContext('gpt-6-luna'));

    const input = String(capturedBody(firstCall(stub)).input);
    expect(input).toContain('Game: standard chess.');
    expect(input).toContain(
      'Board (rank 8 first, uppercase = White, lowercase = Black, . = empty):',
    );
    expect(input).toContain(TEST_POSITION.board[0]);
    expect(input).toContain('Side to move in check: no.');
    expect(input).toContain('Material: White 8 pawns, 2 knights, 2 bishops, 2 rooks, 1 queen');
    expect(input).not.toContain('FEN');
  });
});
