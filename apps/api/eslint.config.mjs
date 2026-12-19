import js from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['dist/**', 'node_modules/**', 'coverage/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@oh-my-kno/web', '@oh-my-kno/web/*', '**/apps/web/**'],
              message: 'Cross-app imports from apps/web are forbidden. Use the OpenAPI contract.',
            },
            {
              regex: '^(\\.\\./)+web(/|$)',
              message: 'Cross-app imports from apps/web are forbidden. Use the OpenAPI contract.',
            },
          ],
        },
      ],
    },
  },
  eslintConfigPrettier,
);
