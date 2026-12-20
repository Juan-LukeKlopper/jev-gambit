/**
 * The client's handling of the structured refusals.
 *
 * Three error codes the server produces - `turn-ambiguous`,
 * `game-length-limit` and `branch-limit` - were missing from the contract's
 * `errorCodeSchema`, so `errorResponseSchema` refused the body and the
 * browser degraded to a generic "the server returned status 409". These
 * tests prove two things for each of them: the body now validates against
 * the contract, and the client turns it into a message a player can act on.
 *
 * The `fetch` implementation is replaced in every test, so no test ever
 * touches a network.
 */

import { CONTRACT_VERSION, errorResponseSchema } from '@jevs-gambit/contracts';
import { describe, expect, it, vi } from 'vitest';

import { ApiClient } from './client.js';
import { describeApiError, isApiError } from './errors.js';
import type { ApiError } from './errors.js';

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** The body the server sends for each refusal. */
function serverBody(code: string, message: string): unknown {
  return {
    contractVersion: CONTRACT_VERSION,
    error: { code, message, requestId: 'req-0042' },
  };
}

async function failureFor(code: string, message: string, status = 409): Promise<ApiError> {
  const mock = vi.fn<FetchLike>(() =>
    Promise.resolve(jsonResponse(serverBody(code, message), status)),
  );
  const client = new ApiClient({ fetchImpl: mock });
  const failure = await client.createGame({ provider: 'jev' }).catch((error: unknown) => error);
  if (!isApiError(failure)) {
    throw new Error('the client did not produce an ApiError');
  }
  return failure;
}

describe('turn-ambiguous', () => {
  const SERVER_MESSAGE =
    'The model may or may not have answered this turn. The server did not retry it automatically, because the call may already have been billed.';

  it('has a body the contract accepts', () => {
    expect(
      errorResponseSchema.safeParse(serverBody('turn-ambiguous', SERVER_MESSAGE)).success,
    ).toBe(true);
  });

  it('tells the player the turn could not be resolved and what to do', async () => {
    const error = await failureFor('turn-ambiguous', SERVER_MESSAGE);

    expect(error.kind).toBe('http');
    expect(error.code).toBe('turn-ambiguous');
    expect(error.status).toBe(409);
    expect(error.requestId).toBe('req-0042');

    const shown = describeApiError(error);
    expect(shown).toContain('could not be resolved safely');
    expect(shown).toContain('Refresh the game');
    // The server's own account is kept, not swallowed.
    expect(shown).toContain('The model may or may not have answered this turn.');
    expect(shown).toContain('did not retry it automatically');
  });

  it('does not promise an automatic retry', async () => {
    const error = await failureFor('turn-ambiguous', SERVER_MESSAGE);

    expect(error.retryable).toBe(false);
    const shown = describeApiError(error).toLowerCase();
    expect(shown).not.toContain('retrying automatically');
    expect(shown).not.toContain('will retry');
    expect(shown).not.toContain('automatically retried');
  });
});

describe('game-length-limit', () => {
  const SERVER_MESSAGE =
    'This line has reached the maximum game length. Start a new game, or continue on another branch.';

  it('has a body the contract accepts', () => {
    expect(
      errorResponseSchema.safeParse(serverBody('game-length-limit', SERVER_MESSAGE)).success,
    ).toBe(true);
  });

  it('tells the player the line has reached the supported length', async () => {
    const error = await failureFor('game-length-limit', SERVER_MESSAGE);

    expect(error.code).toBe('game-length-limit');
    expect(error.status).toBe(409);

    const shown = describeApiError(error);
    expect(shown).toContain('no more moves can be added to it');
    expect(shown).toContain('maximum game length');
    expect(error.retryable).toBe(false);
  });
});

describe('branch-limit', () => {
  const SERVER_MESSAGE =
    'This game already has the maximum number of branches. Start a new game instead.';

  it('has a body the contract accepts', () => {
    expect(errorResponseSchema.safeParse(serverBody('branch-limit', SERVER_MESSAGE)).success).toBe(
      true,
    );
  });

  it('tells the player the game already holds the maximum number of branches', async () => {
    const error = await failureFor('branch-limit', SERVER_MESSAGE);

    expect(error.code).toBe('branch-limit');
    expect(error.status).toBe(409);

    const shown = describeApiError(error);
    expect(shown).toContain('no more branches can be added to it');
    expect(shown).toContain('maximum number of branches');
    expect(error.retryable).toBe(false);
  });
});

describe('forbidden', () => {
  it('tells a BYOK player to check their key', async () => {
    const error = await failureFor('forbidden', 'This request was refused.', 403);
    const shown = describeApiError(error);

    expect(shown).toContain('check that it is correct');
    expect(shown).toContain('free demo');
    expect(shown).toContain('This request was refused.');
  });

  it("keeps an origin refusal in the server's own words", async () => {
    const error = await failureFor('forbidden', 'This request origin is not allowed.', 403);
    const shown = describeApiError(error);

    expect(shown).toContain('This request origin is not allowed.');
    expect(shown).not.toContain('brought your own key');
  });
});

describe('the three refusals', () => {
  it('map to three different messages', async () => {
    const ambiguous = describeApiError(
      await failureFor(
        'turn-ambiguous',
        'The model may or may not have answered this turn. The server did not retry it automatically, because the call may already have been billed.',
      ),
    );
    const tooLong = describeApiError(
      await failureFor(
        'game-length-limit',
        'This line has reached the maximum game length. Start a new game, or continue on another branch.',
      ),
    );
    const tooManyBranches = describeApiError(
      await failureFor(
        'branch-limit',
        'This game already has the maximum number of branches. Start a new game instead.',
      ),
    );

    expect(new Set([ambiguous, tooLong, tooManyBranches]).size).toBe(3);
  });

  it('are never answered with a generic message', async () => {
    for (const [code, message] of [
      [
        'turn-ambiguous',
        'The model may or may not have answered this turn. The server did not retry it automatically, because the call may already have been billed.',
      ],
      [
        'game-length-limit',
        'This line has reached the maximum game length. Start a new game, or continue on another branch.',
      ],
      [
        'branch-limit',
        'This game already has the maximum number of branches. Start a new game instead.',
      ],
    ] as const) {
      const error = await failureFor(code, message);
      expect(error.message).not.toBe('The server returned status 409.');
      expect(error.message.length).toBeGreaterThan(0);
    }
  });
});
