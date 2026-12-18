import js from '@eslint/js';
import nextPlugin from '@next/eslint-plugin-next';
import eslintConfigPrettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['.next/**', 'out/**', 'node_modules/**', 'next-env.d.ts', 'src/lib/api/schema.d.ts'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    plugins: {
      '@next/next': nextPlugin,
    },
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    rules: {
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs['core-web-vitals'].rules,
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
              group: ['@oh-my-kno/api', '@oh-my-kno/api/*', '**/apps/api/**'],
              message:
                'Cross-app imports from apps/api are forbidden. Use src/lib/api/schema.d.ts.',
            },
            {
              regex: '^(\\.\\./)+api(/|$)',
              message:
                'Cross-app imports from apps/api are forbidden. Use src/lib/api/schema.d.ts.',
            },
          ],
        },
      ],
    },
  },
  eslintConfigPrettier,
);
