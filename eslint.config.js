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

/**
 * Build a `no-restricted-imports` rule from a list of forbidden module
 * specifiers.
 *
 * `paths` is the correct key for restricting *module specifiers*; the
 * `patterns` key restricts named imports *within* a module and cannot express
 * "this package may not import that package". ESLint matches `paths` entries
 * against the import source, including relative specifiers, and supports
 * gitignore-style globs.
 *
 * @param {Array<{ name: string, message: string }>} paths
 */
const boundary = (paths) => ({
  'no-restricted-imports': ['error', { paths }],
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
      '**/.opencode/**',
      '**/.agents/**',
      'scripts/oracle/**',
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
    rules: boundary([
      {
        name: 'chess.js',
        message: 'packages/contracts must not depend on the rules engine.',
      },
      { name: 'phaser', message: 'packages/contracts must not depend on a renderer.' },
      { name: 'wrangler', message: 'packages/contracts must not depend on a platform runtime.' },
      { name: 'miniflare', message: 'packages/contracts must not depend on a platform runtime.' },
      {
        name: '@jevs-gambit/chess-core',
        message: 'packages/contracts is the lower layer; it cannot import chess-core.',
      },
    ]),
  },
  {
    // chess-core must not know about providers or the transport layer.
    files: ['packages/chess-core/**/*.ts'],
    rules: boundary([
      { name: 'phaser', message: 'packages/chess-core must not depend on a renderer.' },
      { name: 'wrangler', message: 'packages/chess-core must not depend on a platform runtime.' },
      { name: 'miniflare', message: 'packages/chess-core must not depend on a platform runtime.' },
      {
        name: '@jevs-gambit/worker',
        message: 'packages/chess-core must not depend on the server.',
      },
      {
        name: '@jevs-gambit/web',
        message: 'packages/chess-core must not depend on the client.',
      },
    ]),
  },
  {
    // The worker owns all provider wire formats and all credential handling.
    files: ['worker/**/*.ts'],
    rules: boundary([
      { name: 'phaser', message: 'The worker must not depend on a renderer.' },
      {
        name: '@jevs-gambit/web',
        message: 'The worker must not depend on the client.',
      },
    ]),
  },
  {
    // The browser must never import provider wire formats or server internals.
    files: ['apps/web/**/*.ts'],
    rules: boundary([
      { name: 'wrangler', message: 'The browser bundle must not depend on a platform runtime.' },
      { name: 'miniflare', message: 'The browser bundle must not depend on a platform runtime.' },
      {
        name: '@jevs-gambit/worker',
        message: 'The browser bundle must not depend on the server.',
      },
    ]),
  },
);
