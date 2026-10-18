import assert from 'node:assert/strict';
import test from 'node:test';
import { editedFileSchema, saveFilesRequestSchema } from '../dist/index.js';

test('edited files refuse paths that climb out of the design', () => {
  assert.equal(editedFileSchema.safeParse({ path: '../etc/passwd', contents: '', baseHash: null }).success, false);
  assert.equal(editedFileSchema.safeParse({ path: '/abs', contents: '', baseHash: null }).success, false);
  assert.equal(editedFileSchema.safeParse({ path: 'app/blocks/Hero.tsx', contents: 'x', baseHash: null }).success, true);
});

test('a save names who made it', () => {
  const parsed = saveFilesRequestSchema.safeParse({ actor: { kind: 'person', name: 'Dana' }, files: [{ path: 'a.ts', contents: '1', baseHash: null }] });
  assert.equal(parsed.success, true);
});
