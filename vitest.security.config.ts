import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

/**
 * The `security` project: adversarial tests against the real Worker.
 *
 * These exercise the attack surface — forged session tokens, replayed
 * requests, oversized bodies, tampered history, unauthorised sponsored
 * inference — against the same runtime the production Worker uses.
 */
export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './worker/wrangler.jsonc' },
      miniflare: {
        compatibilityFlags: ['nodejs_compat'],
        compatibilityDate: '2026-10-01',
      },
    }),
  ],
  test: {
    name: 'security',
    environment: 'workers',
    include: ['tests/security/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    fileParallelism: false,
  },
});
