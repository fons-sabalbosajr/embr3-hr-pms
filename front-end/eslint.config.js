import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{js,jsx}'],
    extends: [
      js.configs.recommended,
      reactHooks.configs['recommended-latest'],
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2020,
      globals: {
        ...globals.browser,
        // Injected by Vite's `define` at build time — see vite.config.js.
        __APP_VERSION__: 'readonly',
        __APP_BUILD__: 'readonly',
        __APP_BUILD_TIME__: 'readonly',
      },
      parserOptions: {
        ecmaVersion: 'latest',
        ecmaFeatures: { jsx: true },
        sourceType: 'module',
      },
    },
    rules: {
      // `_` marks a deliberately unused binding. ESLint 9 changed the
      // `caughtErrors` default to 'all', which turned this codebase's existing
      // `catch (_) {}` / `catch (err) {}` swallow idiom into ~270 errors.
      // `caughtErrors: 'none'` restores the ESLint 8 behaviour the code was
      // written against; unused variables and imports are still reported.
      'no-unused-vars': [
        'error',
        {
          varsIgnorePattern: '^[A-Z_]',
          argsIgnorePattern: '^_',
          caughtErrors: 'none',
        },
      ],
      // Empty catch blocks are used deliberately to swallow non-critical
      // failures (storage access, clipboard, optional parsing).
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  {
    // Build/tooling config files run in Node, not the browser.
    files: ['vite.config.js', 'eslint.config.js'],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    // Context modules deliberately export the context object and its consumer
    // hook alongside the provider component. That is the idiomatic React
    // pattern; the rule only affects dev-time Fast Refresh, and splitting these
    // files would churn every import site for no runtime benefit.
    files: ['src/context/**/*.jsx'],
    rules: {
      'react-refresh/only-export-components': 'off',
    },
  },
])
