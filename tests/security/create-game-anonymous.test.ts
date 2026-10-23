import { describe, expect, it } from 'vitest';
import { callApi, expectErrorBody, jsonRequest } from '../integration/support/api.js';

/**
 * The per-visitor active-game cap of this environment
 * (`CREATE_GAME_ACTIVE_CAP_PER_VISITOR` in `vitest.security.config.ts`).
 */
const PER_VISITOR_ACTIVE_CAP = 20;

/**
 * The global cap of this environment
 * (`CREATE_GAME_RATE_LIMIT_GLOBAL` and `CREATE_GAME_ACTIVE_CAP_GLOBAL`).
 */
const GLOBAL_CAP = 100;

/** A game creation with no visitor cookie at all. */
function cookielessCreate(): Promise<Awaited<ReturnType<typeof callApi>>> {
  return callApi('/api/game', jsonRequest('POST', { provider: 'mock', humanColor: 'white' }));
}

describe('create-game cookieless traffic', () => {
  it('does not let one cookieless visitor lock out another cookieless visitor', async () => {
    // None of these requests presents the visitor cookie, so none of them is
    // the same visitor as any other. Under a shared bucket, the traffic
    // below would fill that bucket and every later cookieless request —
    // from anybody, anywhere — would be refused for the whole TTL.
    for (let index = 0; index < PER_VISITOR_ACTIVE_CAP; index += 1) {
      const response = await cookielessCreate();
      expect(response.status).toBe(200);
    }

    // The next cookieless visitor still gets a game.
    const next = await cookielessCreate();
    expect(next.status).toBe(200);
  });

  it('bounds cookieless traffic with the global cap', async () => {
    // The per-visitor caps do not apply to a client that discards cookies,
    // so the *global* cap is what bounds it. The traffic above has already
    // used part of the window; the rest of the window is spent here.
    let refused = false;
    for (let index = 0; index < GLOBAL_CAP * 2; index += 1) {
      const response = await cookielessCreate();
      if (response.status === 429) {
        refused = true;
        expectErrorBody(response, 'rate-limited', 429);
        break;
      }
      expect(response.status).toBe(200);
    }
    expect(refused).toBe(true);
  });
});
