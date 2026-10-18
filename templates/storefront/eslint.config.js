import js from '@eslint/js';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const banned = [
  { selector: "CallExpression[callee.name='eval']", message: 'eval is not allowed in storefronts.' },
  { selector: "NewExpression[callee.name='Function']", message: 'new Function is not allowed in storefronts.' },
  {
    selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
    message: 'Raw HTML is not allowed. Render text, or use content fields.',
  },
  { selector: "MemberExpression[object.name='document'][property.name='cookie']", message: 'Storefronts never read or write cookies.' },
  { selector: "MemberExpression[object.name='document'][property.name='write']", message: 'document.write is not allowed.' },
  { selector: "JSXOpeningElement[name.name='script']", message: 'Scripts come only from the kit.' },
  { selector: "JSXOpeningElement[name.name='iframe']", message: 'Embeds need the builder recipe for embeds.' },
];

export default tseslint.config(
  { ignores: ['build', '.react-router', 'node_modules', '.studio'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  jsxA11y.flatConfigs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'no-restricted-syntax': ['error', ...banned],
      'no-restricted-imports': [
        'error',
        { patterns: [{ group: ['http://*', 'https://*'], message: 'Load packages through npm, not from a URL.' }] },
      ],
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['app/blocks/**/*.tsx'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...banned,
        {
          selector: 'JSXText[value=/\\S+\\s+\\S+\\s+\\S+\\s+\\S+\\s+\\S+/]',
          message: 'Shopper-facing words go in app/content.ts, so the merchant can edit them. Use <Text field="..." />.',
        },
      ],
    },
  },
);
