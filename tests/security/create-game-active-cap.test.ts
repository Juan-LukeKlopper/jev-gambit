import { describe, expect, it } from 'vitest';
import { callApi, expectErrorBody, jsonRequest } from '../integration/support/api.js';

/**
 * The per-visitor active-game cap of this environment
 * (`CREATE_GAME_ACTIVE_CAP_PER_VISITOR` in `vitest.security.config.ts`).
 */
const PER_VISITOR_ACTIVE_CAP = 20;

describe('create-game active cap', () => {
  it('enforces the per-visitor active-game cap', async () => {
    // The cap is charged to the visitor that presents the cookie, so the
    // same visitor is used throughout: these are one visitor's games, not
    // one visitor per request.
    const cookie = `__jg_visitor=${crypto.randomUUID()}`;

    for (let index = 0; index < PER_VISITOR_ACTIVE_CAP; index += 1) {
      const response = await callApi(
        '/api/game',
        jsonRequest('POST', { provider: 'mock', humanColor: 'white' }, { Cookie: cookie }),
      );
      expect(response.status).toBe(200);
    }

    const refused = await callApi(
      '/api/game',
      jsonRequest('POST', { provider: 'mock', humanColor: 'white' }, { Cookie: cookie }),
    );
    expect(refused.status).toBe(429);
    expectErrorBody(refused, 'rate-limited', 429);
  });

  it('does not charge a failed creation to the active cap', async () => {
    // A creation that fails — here because the model provider is not
    // configured for this deployment — must give its slot back, so that a
    // failing client cannot use the cap to lock itself out.
    const cookie = `__jg_visitor=${crypto.randomUUID()}`;

    // Fill every slot but one.
    for (let index = 0; index < PER_VISITOR_ACTIVE_CAP - 1; index += 1) {
      const response = await callApi(
        '/api/game',
        jsonRequest('POST', { provider: 'mock', humanColor: 'white' }, { Cookie: cookie }),
      );
      expect(response.status).toBe(200);
    }

    // The human plays Black, so the model has to open the game: the failure
    // happens after the admission, not before it.
    const failed = await callApi(
      '/api/game',
      jsonRequest('POST', { provider: 'jev', humanColor: 'black' }, { Cookie: cookie }),
    );
    expect(failed.status).toBe(503);
    expectErrorBody(failed, 'provider-not-configured', 503);

    // The last slot is still free: the failed creation gave it back.
    const last = await callApi(
      '/api/game',
      jsonRequest('POST', { provider: 'mock', humanColor: 'white' }, { Cookie: cookie }),
    );
    expect(last.status).toBe(200);

    // And now the cap is reached.
    const refused = await callApi(
      '/api/game',
      jsonRequest('POST', { provider: 'mock', humanColor: 'white' }, { Cookie: cookie }),
    );
    expect(refused.status).toBe(429);
    expectErrorBody(refused, 'rate-limited', 429);
  });
});
