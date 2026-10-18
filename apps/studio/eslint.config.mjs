import tseslint from 'typescript-eslint';

export default [
  { files: ['src/**/*.ts'], languageOptions: { parser: tseslint.parser } },
  {
    files: ['src/engine/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [{ group: ['**/hosts/**', '**/hosts'], message: 'The engine reaches its host only through the ports in engine/ports.ts.' }] }],
    },
  },
];
