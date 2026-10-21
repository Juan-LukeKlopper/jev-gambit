/**
 * Live provider tests — TypeSafe Jev.
 *
 * These make **real, billable** calls to `api.typesafe.ai`. They are:
 *
 *  - excluded from `pnpm check` and from every release gate;
 *  - skipped entirely when no credential is configured, so the suite is honest
 *    about what it did and did not verify;
 *  - bounded by a hard call budget, so a mistaken loop cannot run up a bill.
 *
 * Run them with `pnpm test:live`.
 */

import { createGame } from '@jevs-gambit/chess-core';
import type { DecisionInput } from '@jevs-gambit/contracts';
import { createJevAdapter } from '@jevs-gambit/worker/providers';
import { beforeAll, describe, expect, it } from 'vitest';

const API_KEY = process.env.TYPESAFE_API_KEY ?? '';
const MODEL = process.env.TYPESAFE_MODEL ?? 'jev-latest';

/**
 * The maximum number of billable calls this file may make.
 *
 * The budget is enforced by a counter, not by convention: every provider call
 * in this file goes through {@link callProvider}, which refuses to exceed it.
 */
const CALL_BUDGET = 6;

let callsMade = 0;

function hasCredential(): boolean {
  return API_KEY.length > 0;
}

/** Perform one provider call, charging it against the budget. */
async function callProvider(
  adapter: ReturnType<typeof createJevAdapter>,
  input: DecisionInput,
): Promise<Awaited<ReturnType<typeof adapter.decideMove>>> {
  if (callsMade >= CALL_BUDGET) {
    throw new Error(`live call budget of ${CALL_BUDGET} exhausted`);
  }
  callsMade += 1;
  return adapter.decideMove(input, {
    requestId: `live-${callsMade}`,
    signal: AbortSignal.timeout(30_000),
    timeoutMs: 25_000,
    model: MODEL,
  });
}

/** Build a real decision input from the opening position. */
function openingInput(): DecisionInput {
  const game = createGame();
  return {
    position: game.decisionState(8),
    legalMoves: game.legalMoves(),
  };
}

describe('live: TypeSafe Jev', () => {
  beforeAll(() => {
    if (!hasCredential()) {
      // Not a failure: the suite reports honestly that it did not run.
      console.warn('[live] TYPESAFE_API_KEY is not set — skipping live TypeSafe verification.');
    }
  });

  it('returns a decision that is a member of the offered candidate set', async () => {
    if (!hasCredential()) {
      expect.soft(hasCredential()).toBe(true);
      return;
    }

    const adapter = createJevAdapter({
      env: { TYPESAFE_API_KEY: API_KEY },
    });

    const input = openingInput();
    const result = await callProvider(adapter, input);

    // The security-critical assertion: whatever the model chose, it must be
    // one of the moves the server offered.
    const offered = new Set(input.legalMoves.map((move) => move.id));
    expect(offered.has(result.selectedId)).toBe(true);

    expect(result.provider).toBe('jev');
    expect(result.model.length).toBeGreaterThan(0);
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('returns a probability distribution over the offered candidates', async () => {
    if (!hasCredential()) {
      expect.soft(hasCredential()).toBe(true);
      return;
    }

    const adapter = createJevAdapter({
      env: { TYPESAFE_API_KEY: API_KEY },
    });

    const input = openingInput();
    const result = await callProvider(adapter, input);

    expect(result.probabilities).toBeDefined();
    const probabilities = result.probabilities ?? {};

    // Every probability must be for a candidate the server offered.
    const offered = new Set(input.legalMoves.map((move) => move.id));
    for (const id of Object.keys(probabilities)) {
      expect(offered.has(id)).toBe(true);
    }

    // The selected move must be one of the distribution's keys.
    expect(Object.keys(probabilities)).toContain(result.selectedId);

    // The distribution should sum to approximately one.
    const total = Object.values(probabilities).reduce((sum, value) => sum + value, 0);
    expect(total).toBeGreaterThan(0.9);
    expect(total).toBeLessThan(1.1);
  });

  it('reports token usage and the exact model version that answered', async () => {
    if (!hasCredential()) {
      expect.soft(hasCredential()).toBe(true);
      return;
    }

    const adapter = createJevAdapter({
      env: { TYPESAFE_API_KEY: API_KEY },
    });

    const input = openingInput();
    const result = await callProvider(adapter, input);

    expect(result.inputTokens).toBeGreaterThan(0);
    // The response model is the concrete version, not the alias we asked for.
    expect(result.model).not.toBe(MODEL);
  });

  it('rejects a credential the provider refuses', async () => {
    if (!hasCredential()) {
      expect.soft(hasCredential()).toBe(true);
      return;
    }

    const adapter = createJevAdapter({
      env: { TYPESAFE_API_KEY: 'not-a-real-key' },
    });

    await expect(callProvider(adapter, openingInput())).rejects.toMatchObject({
      kind: 'authentication',
    });
  });

  it('refuses to choose a move that was never offered', async () => {
    if (!hasCredential()) {
      expect.soft(hasCredential()).toBe(true);
      return;
    }

    const adapter = createJevAdapter({
      env: { TYPESAFE_API_KEY: API_KEY },
    });

    // Offer the model a single candidate it must pick. If the adapter's
    // membership check were removed, a provider answering with anything else
    // would sail through. Here we assert the opposite direction: the chosen
    // id is always one we offered, even under a one-option choice.
    const game = createGame();
    const legalMoves = game.legalMoves();
    const single = legalMoves.slice(0, 1);
    if (single.length === 0) {
      expect.soft(single.length).toBeGreaterThan(0);
      return;
    }

    const result = await callProvider(adapter, {
      position: game.decisionState(8),
      legalMoves: single,
    });

    expect(result.selectedId).toBe(single[0]?.id);
  });
});
