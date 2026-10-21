import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';

/**
 * Flat ESLint config for Jev's Gambit.
 *
 * Enforced rules of note:
 *  - `no-explicit-any` is an error: the domain is fully typed, `any` is a bug.
 *  - `no-non-null-assertion` is an error: assertions must be justified by a guard.
 *  - `@typescript-eslint/no-floating-promises` catches unhandled async work.
 *  - Import boundaries keep provider wire formats out of chess-core and keep
 *    server-only code out of the browser bundle.
 */

const boundary = (patterns, message) => ({
  'no-restricted-imports': ['error', { patterns, message }],
});

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/.wrangler/**',
      '**/playwright-report/**',
      '**/test-results/**',
      '**/vendor/**',
    ],
  },

  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,

  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/no-unnecessary-condition': 'off',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/no-import-type-side-effects': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        { allowNumber: true, allowBoolean: true },
      ],
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': [
        'error',
        { checksVoidReturn: { arguments: false, attributes: false } },
      ],
      'no-console': ['error', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'prefer-const': 'error',
      'no-var': 'error',
      'object-shorthand': 'error',
      'no-implicit-coercion': ['error', { boolean: false }],
    },
  },

  // ── Browser / DOM code ────────────────────────────────────────────────
  {
    files: ['apps/web/**/*.{ts,tsx}', 'tests/e2e/**/*.{ts,tsx}'],
    languageOptions: {
      globals: { ...globals.browser },
    },
    rules: {
      'no-console': 'off',
    },
  },

  // ── Server / Worker code ──────────────────────────────────────────────
  {
    files: ['worker/**/*.ts', 'packages/**/*.ts', 'tests/{integration,security}/**/*.ts'],
    languageOptions: {
      globals: { ...globals.node },
    },
    rules: {
      'no-console': ['error', { allow: ['warn', 'error', 'info'] }],
    },
  },

  // ── Node tooling / config ─────────────────────────────────────────────
  {
    files: ['*.config.{js,ts,mjs}', 'scripts/**/*.ts', '**/*.config.ts'],
    languageOptions: {
      globals: { ...globals.node },
    },
    rules: {
      'no-console': 'off',
    },
  },

  // ── Import boundaries ─────────────────────────────────────────────────
  {
    // contracts is the shared seam: it must stay dependency-light and pure.
    files: ['packages/contracts/**/*.ts'],
    rules: boundary(
      [
        {
          group: ['chess.js', 'phaser', 'wrangler', 'miniflare', '@cloudflare/*'],
          message: 'packages/contracts must stay runtime-agnostic and free of engine/provider imports.',
        },
      ],
      'packages/contracts must not import engine or provider modules.',
    ),
  },
  {
    // chess-core must not know about providers or the transport layer.
    files: ['packages/chess-core/**/*.ts'],
    rules: boundary(
      [
        {
          group: ['phaser', 'wrangler', 'miniflare', '@cloudflare/*'],
          message: 'packages/chess-core must not import rendering or platform runtime modules.',
        },
        {
          group: ['**/providers/**', '**/worker/**', '**/apps/web/**'],
          message: 'packages/chess-core must not import provider or transport modules.',
        },
      ],
      'packages/chess-core must not depend on providers, transports or rendering.',
    ),
  },
  {
    // The worker owns all provider wire formats and all credential handling.
    files: ['worker/**/*.ts'],
    rules: boundary(
      [
        {
          group: ['phaser', '**/apps/web/**'],
          message: 'The worker must not import browser or rendering code.',
        },
      ],
      'The worker must not import browser code.',
    ),
  },
  {
    // The browser must never import provider wire formats or server internals.
    files: ['apps/web/**/*.ts'],
    rules: boundary(
      [
        {
          group: ['**/worker/**', '**/providers/**', 'wrangler', 'miniflare'],
          message:
            'The browser bundle must not import server, provider or Workers-runtime modules.',
        },
      ],
      'The browser bundle must not import server or provider modules.',
    ),
  },
);
