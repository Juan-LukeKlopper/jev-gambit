import { describe, expect, it } from 'vitest';

import { callApi, jsonRequest } from './support/api.js';

describe('visitor cookie', () => {
  it('is set on game creation and round-trips', async () => {
    const created = await callApi(
      '/api/game',
      jsonRequest('POST', { provider: 'mock', humanColor: 'white' }),
    );
    expect(created.status).toBe(200);
    const match = /__jg_visitor=([0-9a-f-]{36})/i.exec(created.headers.get('set-cookie') ?? '');
    expect(match).not.toBeNull();
    if (match === null) return;
    const id = match[1];
    const second = await callApi(
      '/api/game',
      jsonRequest(
        'POST',
        { provider: 'mock', humanColor: 'white' },
        { Cookie: `__jg_visitor=${id}` },
      ),
    );
    expect(second.status).toBe(200);
  });
});
