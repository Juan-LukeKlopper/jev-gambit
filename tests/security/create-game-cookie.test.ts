import { describe, expect, it } from 'vitest';
import { callApi, jsonRequest } from '../integration/support/api.js';

describe('create-game cookie', () => {
  it('mints an HttpOnly, SameSite=Lax visitor cookie on first creation', async () => {
    const response = await callApi(
      '/api/game',
      jsonRequest('POST', { provider: 'mock', humanColor: 'white' }),
    );
    expect(response.status).toBe(200);
    const setCookie = response.headers.get('set-cookie');
    expect(setCookie).not.toBeNull();
    expect(setCookie).toContain('__jg_visitor=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Lax');
  });
});
