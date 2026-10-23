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
        // A test-only session-signing key.
        //
        // `STATE_SIGNING_KEY` is a production *secret* and is deliberately not
        // present in any test environment, but the Worker refuses to mint
        // session tokens without one. This value is used only by the test
        // runner, is never a credential for anything, and grants access to
        // nothing outside the ephemeral Miniflare runtime.
        bindings: {
          STATE_SIGNING_KEY: 'd701e8128c8a8ca5271517b8e284d5227d59346b55366822070c052aedd31522',
          SESSION_PAID_REQUEST_BUDGET: '0',
          // Low create-game bounds so the bounding suite can exercise refusal
          // without sending thousands of requests. The mock provider keeps
          // these tests cheap.
          CREATE_GAME_RATE_LIMIT_PER_VISITOR: '30',
          CREATE_GAME_RATE_LIMIT_GLOBAL: '100',
          CREATE_GAME_RATE_WINDOW_SECONDS: '600',
          CREATE_GAME_ACTIVE_CAP_PER_VISITOR: '20',
          CREATE_GAME_ACTIVE_CAP_GLOBAL: '100',
          CREATE_GAME_ACTIVE_TTL_HOURS: '24',
        },
      },
    }),
  ],
  test: {
    name: 'security',
    // No `environment` option: the Cloudflare Workers pool always runs the
    // tests inside an environment that provides the Workers runtime APIs, and
    // `@cloudflare/vitest-plugin@1.4` refuses to start when one is set.
    include: ['tests/security/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    fileParallelism: false,
  },
});
