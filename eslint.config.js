import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';

// One lint config for the whole repo. apps/mobile gets its own config in Phase 4.
export default [
  {
    ignores: ['**/node_modules/**', '**/dist/**', 'apps/mobile/**', 'data/**', 'docs/site/**'],
  },
  js.configs.recommended,
  {
    files: ['**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
  {
    // Server-side code runs in Node.
    files: ['apps/api/**/*.js', 'packages/shared/**/*.js', 'scripts/**/*.js', '*.js'],
    languageOptions: { globals: globals.node },
  },
  {
    // The API's static dev pages (e.g. /dev/publish) run in the browser, not in Node.
    files: ['apps/api/public/**/*.js'],
    languageOptions: { globals: globals.browser },
  },
  {
    // Dashboard code runs in the browser. The react plugin only teaches ESLint that JSX uses imports.
    files: ['apps/web/**/*.{js,jsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { react },
    rules: {
      'react/jsx-uses-vars': 'error',
      'react/jsx-uses-react': 'error',
    },
  },
];
