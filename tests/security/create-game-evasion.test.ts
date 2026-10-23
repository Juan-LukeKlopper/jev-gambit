import { describe, expect, it } from 'vitest';
import { callApi, expectErrorBody } from '../integration/support/api.js';

describe('create-game global evasion', () => {
  it('bounds evasion by minting fresh cookies via the global aggregate limit', async () => {
    let refused = false;
    for (let i = 0; i < 101; i++) {
      const response = await callApi('/api/game', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          Cookie: `__jg_visitor=${crypto.randomUUID()}`,
        },
        body: JSON.stringify({ provider: 'mock', humanColor: 'white' }),
      });
      if (response.status === 429) {
        refused = true;
        expectErrorBody(response, 'rate-limited', 429);
        break;
      }
    }
    expect(refused).toBe(true);
  });
});
