import tseslint from 'typescript-eslint';

export default [
  {
    files: ['src/**/*.ts'],
    languageOptions: { parser: tseslint.parser },
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['@pgege/kaboo-studio/dist/**'], message: 'The host uses kaboo-studio through its entry and its ports, not its internals.' }] }],
    },
  },
];
