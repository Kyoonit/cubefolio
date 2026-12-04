// ESLint flat configuration. `npm run lint` runs it with --max-warnings 0, then Prettier.
import js from '@eslint/js'
import { defineConfig, globalIgnores } from 'eslint/config'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import tseslint from 'typescript-eslint'
import mas from './scripts/eslint/mas-plugin.mjs'

export default defineConfig([
  globalIgnores([
    '**/node_modules/',
    '**/dist/',
    'coverage/',
    'agents/**/build/',
    'agents/**/.gradle/',
    'packages/contracts/schemas/',
    '.mas-data/',
    '.claude/',
    'apps/*/out/',
    'apps/*/out-e2e/',
    'test-results/',
    'playwright-report/',
  ]),
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/only-throw-error': 'error',
      eqeqeq: ['error', 'always'],
    },
  },
  {
    // The .js, .mjs and .cjs files too: an import is not allowed by its file's extension (TEC-01).
    files: ['packages/**/*.{ts,tsx,js,mjs,cjs}', 'apps/**/*.{ts,tsx,js,mjs,cjs}'],
    plugins: { mas },
    rules: { 'mas/boundaries': 'error', 'mas/filename-case': 'error' },
  },
  {
    // The window: browser globals and the rules of hooks (wave 07).
    files: ['apps/desktop/src/renderer/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended],
    languageOptions: { globals: globals.browser },
  },
  {
    // No text written in the window's code (docs/UI_DESIGN.md, section 5): the development page
    // is left out.
    files: ['apps/desktop/src/renderer/**/*.{ts,tsx}'],
    ignores: ['apps/desktop/src/renderer/dev/**'],
    rules: { 'mas/no-literal-ui-text': 'error' },
  },
  {
    // The layout checks run functions inside the page: browser globals (D-138).
    files: ['apps/desktop/test/layout/**/*.ts'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: { globals: globals.node },
  },
])
