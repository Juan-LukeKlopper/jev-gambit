import { describe, expect, it } from 'vitest';
import { decisionResultSchema } from '@jevs-gambit/contracts';
import { createMockAdapter } from '../mock.js';
import { CANDIDATE_IDS, TEST_INPUT, inputWithMoveNumber } from '../fixtures/common.js';
import { captureProviderError, makeContext } from './helpers.js';

describe('mock provider', () => {
  it('answers without a credential and without a network call', async () => {
    const adapter = createMockAdapter();

    const result = await adapter.decideMove(TEST_INPUT, makeContext('mock-deterministic'));

    expect(result.provider).toBe('mock');
    expect(result.model).toBe('mock-deterministic');
    expect(CANDIDATE_IDS).toContain(result.selectedId);
  });

  it('is deterministic: the same input always yields the same answer', async () => {
    const adapter = createMockAdapter();

    const first = await adapter.decideMove(TEST_INPUT, makeContext('mock-deterministic'));
    const second = await adapter.decideMove(TEST_INPUT, makeContext('mock-deterministic'));

    expect(second.selectedId).toBe(first.selectedId);
    expect(second.probabilities).toEqual(first.probabilities);
    expect(second.confidence).toBe(first.confidence);
  });

  it('does not depend on the order in which the candidates are listed', async () => {
    const adapter = createMockAdapter();
    const reversed = {
      ...TEST_INPUT,
      legalMoves: [...TEST_INPUT.legalMoves].reverse(),
    };

    const forward = await adapter.decideMove(TEST_INPUT, makeContext('mock-deterministic'));
    const backward = await adapter.decideMove(reversed, makeContext('mock-deterministic'));

    expect(backward.selectedId).toBe(forward.selectedId);
  });

  it('returns a complete distribution over every candidate', async () => {
    const adapter = createMockAdapter();

    const result = await adapter.decideMove(TEST_INPUT, makeContext('mock-deterministic'));

    const probabilities = result.probabilities;
    if (probabilities === undefined) {
      throw new Error('expected a probability distribution');
    }
    expect(Object.keys(probabilities).sort()).toEqual([...CANDIDATE_IDS].sort());

    const total = Object.values(probabilities).reduce((sum, value) => sum + value, 0);
    expect(total).toBeCloseTo(1, 6);

    for (const value of Object.values(probabilities)) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it('ranks the selected move first', async () => {
    const adapter = createMockAdapter();

    const result = await adapter.decideMove(TEST_INPUT, makeContext('mock-deterministic'));

    const probabilities = result.probabilities;
    if (probabilities === undefined) {
      throw new Error('expected a probability distribution');
    }
    const selected = probabilities[result.selectedId];
    expect(selected).toBeDefined();
    for (const [id, value] of Object.entries(probabilities)) {
      if (id !== result.selectedId) {
        expect(value).toBeLessThan(selected ?? 0);
      }
    }
    expect(result.confidence).toBe(selected);
  });

  it('behaves differently for different positions', async () => {
    const adapter = createMockAdapter();
    const selections = new Set<string>();

    for (let moveNumber = 1; moveNumber <= 12; moveNumber += 1) {
      const result = await adapter.decideMove(
        inputWithMoveNumber(moveNumber),
        makeContext('mock-deterministic'),
      );
      selections.add(result.selectedId);
    }

    expect(selections.size).toBeGreaterThan(1);
  });

  it('produces a result that satisfies the shared contract', async () => {
    const adapter = createMockAdapter();

    const result = await adapter.decideMove(TEST_INPUT, makeContext('mock-deterministic'));

    expect(decisionResultSchema.safeParse(result).success).toBe(true);
  });

  it('honours an already-aborted caller signal', async () => {
    const adapter = createMockAdapter();
    const controller = new AbortController();
    controller.abort();

    const error = await captureProviderError(
      adapter.decideMove(
        TEST_INPUT,
        makeContext('mock-deterministic', { signal: controller.signal }),
      ),
    );

    expect(error.kind).toBe('timeout');
  });
});
