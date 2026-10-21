import { describe, expect, it } from 'vitest';
import { decisionResultSchema, moveIdSchema } from '@jevs-gambit/contracts';
import { createClefAdapter } from '../clef.js';
import { createJevAdapter } from '../jev.js';
import { createMockAdapter } from '../mock.js';
import { createOpenAiAdapter } from '../openai.js';
import { CLEF_VALID_RESPONSE } from '../fixtures/clef.js';
import { JEV_VALID_RESPONSE } from '../fixtures/jev.js';
import { OPENAI_VALID_RESPONSE } from '../fixtures/openai.js';
import { CANDIDATE_IDS, TEST_INPUT } from '../fixtures/common.js';
import { createJsonStub, makeContext } from './helpers.js';

/**
 * The adapter layer is the boundary between untrusted provider bytes and the
 * server's own contract. Whatever an adapter returns must satisfy the shared
 * `DecisionResult` schema and must name one of the candidates the server
 * offered.
 */
describe('adapter contract', () => {
  const adapters = [
    {
      name: 'jev',
      model: 'jev-latest',
      adapter: createJevAdapter({
        env: { TYPESAFE_API_KEY: 'ts-value-123456' },
        fetchImpl: createJsonStub(200, JEV_VALID_RESPONSE).fetch,
      }),
    },
    {
      name: 'clef',
      model: 'clef-flash',
      adapter: createClefAdapter({
        env: { CLOUDFLARE_API_TOKEN: 'cf-value-123456', CLOUDFLARE_ACCOUNT_ID: 'acct-1' },
        fetchImpl: createJsonStub(200, CLEF_VALID_RESPONSE).fetch,
      }),
    },
    {
      name: 'openai',
      model: 'gpt-6-luna',
      adapter: createOpenAiAdapter({
        env: { OPENAI_API_KEY: 'sk-value-123456' },
        fetchImpl: createJsonStub(200, OPENAI_VALID_RESPONSE).fetch,
      }),
    },
    {
      name: 'mock',
      model: 'mock-deterministic',
      adapter: createMockAdapter(),
    },
  ];

  for (const entry of adapters) {
    it(`${entry.name} returns a result that satisfies the shared contract`, async () => {
      const result = await entry.adapter.decideMove(TEST_INPUT, makeContext(entry.model));

      const parsed = decisionResultSchema.safeParse(result);
      expect(parsed.success).toBe(true);
      expect(moveIdSchema.safeParse(result.selectedId).success).toBe(true);
      expect(CANDIDATE_IDS).toContain(result.selectedId);
      expect(result.provider).toBe(entry.name);
      expect(result.model.length).toBeGreaterThan(0);
      expect(Number.isInteger(result.latencyMs)).toBe(true);
      expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    });
  }

  it('never reports a probability outside the unit interval', async () => {
    for (const entry of adapters) {
      const result = await entry.adapter.decideMove(TEST_INPUT, makeContext(entry.model));
      for (const value of Object.values(result.probabilities ?? {})) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
    }
  });
});
