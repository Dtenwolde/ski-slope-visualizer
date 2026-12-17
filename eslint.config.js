// Lint for the page (web/), the build and test scripts, and the service worker.
//   npm run lint
import js from '@eslint/js';
import globals from 'globals';

const rules = {
  ...js.configs.recommended.rules,
  'no-unused-vars': ['error', { args: 'after-used', caughtErrors: 'none', ignoreRestSiblings: true }],
  'no-empty': ['error', { allowEmptyCatch: true }],
  eqeqeq: ['error', 'always', { null: 'ignore' }],      // `x == null` asks for null and undefined at once
  'no-var': 'error',
  'prefer-const': ['error', { destructuring: 'all' }],
  'no-shadow': ['error', { builtinGlobals: false }],
  'no-implicit-globals': 'error',
};

export default [
  { ignores: ['node_modules/', 'data/', 'web/data/', 'out/'] },
  {
    files: ['web/js/**/*.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.browser, maplibregl: 'readonly' } },
    rules,
  },
  {
    files: ['web/js/core/duckdb-worker.js'],
    languageOptions: { sourceType: 'script', globals: globals.worker },
    rules,
  },
  {
    files: ['web/sw.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'script', globals: globals.serviceworker },
    rules: { ...rules, 'no-implicit-globals': 'off' },      // a worker's script has its scope to itself
  },
  {
    // The walk-throughs hand functions to the browser: those see the page's globals.
    files: ['scripts/**/*.mjs', 'tests/**/*.mjs', 'eslint.config.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node, ...globals.browser, skiApp: 'readonly' } },
    rules: { ...rules, 'no-shadow': 'off' },
  },
];
