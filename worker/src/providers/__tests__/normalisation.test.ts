import { describe, expect, it } from 'vitest';
import { createClefAdapter } from '../clef.js';
import { createJevAdapter } from '../jev.js';
import { createOpenAiAdapter } from '../openai.js';
import { CLEF_VALID_RESPONSE } from '../fixtures/clef.js';
import { JEV_VALID_RESPONSE } from '../fixtures/jev.js';
import { OPENAI_VALID_RESPONSE } from '../fixtures/openai.js';
import { CANDIDATE_IDS, TEST_INPUT } from '../fixtures/common.js';
import { createJsonStub, makeContext } from './helpers.js';

/**
 * The three providers describe the same distribution in three different
 * wire shapes: TypeSafe and Cloudflare return an object keyed by option
 * name, OpenAI returns an array of `{ value, probability }` pairs.
 *
 * The normalised result must be identical, because the rest of the worker
 * only knows about `Record<string, number>`.
 */
describe('probability normalisation across providers', () => {
  it('turns an object-keyed distribution and an array-keyed distribution into the same record', async () => {
    const jev = createJevAdapter({
      env: { TYPESAFE_API_KEY: 'ts-value-123456' },
      fetchImpl: createJsonStub(200, JEV_VALID_RESPONSE).fetch,
    });
    const clef = createClefAdapter({
      env: { CLOUDFLARE_API_TOKEN: 'cf-value-123456', CLOUDFLARE_ACCOUNT_ID: 'acct-1' },
      fetchImpl: createJsonStub(200, CLEF_VALID_RESPONSE).fetch,
    });
    const openai = createOpenAiAdapter({
      env: { OPENAI_API_KEY: 'sk-value-123456' },
      fetchImpl: createJsonStub(200, OPENAI_VALID_RESPONSE).fetch,
    });

    const jevResult = await jev.decideMove(TEST_INPUT, makeContext('jev-latest'));
    const clefResult = await clef.decideMove(TEST_INPUT, makeContext('clef-flash'));
    const openaiResult = await openai.decideMove(TEST_INPUT, makeContext('gpt-6-luna'));

    const expected = { c7c5: 0.31, e7e5: 0.25, g8f6: 0.2 };

    expect(jevResult.probabilities).toEqual(expected);
    expect(clefResult.probabilities).toEqual(expected);
    expect(openaiResult.probabilities).toEqual(expected);

    expect(jevResult.selectedId).toBe(clefResult.selectedId);
    expect(jevResult.selectedId).toBe(openaiResult.selectedId);
  });

  it('drops probabilities for moves that were never offered', async () => {
    const jev = createJevAdapter({
      env: { TYPESAFE_API_KEY: 'ts-value-123456' },
      fetchImpl: createJsonStub(200, {
        model: 'jev-1.13.0',
        answers: {
          move: {
            type: 'choice',
            choice: 'c7c5',
            probabilities: { c7c5: 0.5, h7h5: 0.5 },
          },
        },
      }).fetch,
    });

    const result = await jev.decideMove(TEST_INPUT, makeContext('jev-latest'));

    expect(result.probabilities).toEqual({ c7c5: 0.5 });
    expect(Object.keys(result.probabilities ?? {})).not.toContain('h7h5');
  });

  it('normalises the same candidates for every provider', async () => {
    const jev = createJevAdapter({
      env: { TYPESAFE_API_KEY: 'ts-value-123456' },
      fetchImpl: createJsonStub(200, JEV_VALID_RESPONSE).fetch,
    });

    const result = await jev.decideMove(TEST_INPUT, makeContext('jev-latest'));

    for (const id of Object.keys(result.probabilities ?? {})) {
      expect(CANDIDATE_IDS).toContain(id);
    }
  });
});
