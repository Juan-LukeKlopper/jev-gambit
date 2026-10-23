import { describe, expect, it } from 'vitest';
import { callApi, expectErrorBody, jsonRequest } from '../integration/support/api.js';

describe('create-game per-visitor burst', () => {
  it('refuses a burst from one visitor once the per-visitor rate is exceeded', async () => {
    const first = await callApi(
      '/api/game',
      jsonRequest('POST', { provider: 'mock', humanColor: 'white' }),
    );
    expect(first.status).toBe(200);
    const match = /__jg_visitor=([0-9a-f-]{36})/i.exec(first.headers.get('set-cookie') ?? '');
    const id = match === null ? undefined : match[1];
    expect(id).toBeDefined();
    if (id === undefined) return;

    let refused = false;
    for (let i = 0; i < 31; i++) {
      const response = await callApi(
        '/api/game',
        jsonRequest(
          'POST',
          { provider: 'mock', humanColor: 'white' },
          { Cookie: `__jg_visitor=${id}` },
        ),
      );
      if (response.status === 429) {
        refused = true;
        expectErrorBody(response, 'rate-limited', 429);
        break;
      }
    }
    expect(refused).toBe(true);
  });
});
