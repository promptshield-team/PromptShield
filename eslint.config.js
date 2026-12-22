import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/node_modules/**', '**/out/**', '**/dist/**', 'testdata/**', 'models/**', '.data/**'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  { files: ['scripts/**'], languageOptions: { globals: globals.node } },
  { rules: { '@typescript-eslint/no-non-null-assertion': 'off' } },
);
