import assert from 'node:assert/strict';
import { test } from 'node:test';
import files from '../dist/chat/chat-files.js';

const { attachedWith } = files;

test("the person's newest message names the files it came with, and its words", () => {
  const input = {
    messages: [
      { id: 'm1', role: 'user', content: 'Hello' },
      {
        id: 'm2',
        role: 'user',
        content: [
          { type: 'text', text: "Here's the hero photo" },
          { type: 'image', source: { type: 'url', value: '/api/commerce/assistant-files/1197' }, metadata: { kaboo_id: '1197', kaboo_kind: 'file' } },
        ],
      },
    ],
  };
  assert.deepEqual(attachedWith(input), { id: 'm2', text: "Here's the hero photo", files: ['1197'] });
});

test('a message without files, or a run a background result started, records nothing', () => {
  assert.equal(attachedWith({ messages: [{ id: 'm1', role: 'user', content: 'Hi' }] }), undefined);
  assert.equal(attachedWith({ messages: [{ id: 'event:1', role: 'user', content: [{ type: 'text', text: 'result' }] }] }), undefined);
});
