import assert from 'node:assert/strict';
import test from 'node:test';
import { actorSchema, studioSchemaSdl } from '../dist/index.js';

test('the contract is kaboo-studio\'s, schema and zod shapes included', () => {
  assert.match(studioSchemaSdl, /type Query/);
  assert.equal(actorSchema.parse({ kind: 'person', name: 'Dana' }).kind, 'person');
});
