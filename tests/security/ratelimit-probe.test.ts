import { describe, expect, it } from 'vitest';
import { env } from 'cloudflare:workers';

describe('platform ratelimit probe', () => {
  it('the ratelimits binding is usable in the local runtime', async () => {
    const binding = (
      env as {
        CREATE_GAME_RATE_LIMIT?: { limit: (o: { key: string }) => Promise<{ success: boolean }> };
      }
    ).CREATE_GAME_RATE_LIMIT;
    expect(binding).toBeDefined();
    if (binding === undefined) return;
    const outcome = await binding.limit({ key: 'probe' });
    expect(typeof outcome.success).toBe('boolean');
  });
});
