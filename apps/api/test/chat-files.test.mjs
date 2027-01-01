import assert from 'node:assert/strict';
import { test } from 'node:test';
import files from '../dist/chat/chat-files.js';

const { attachedWith, filesContext } = files;

const file = (id, extra = {}) => ({
  id: String(id),
  name: `file-${id}.jpg`,
  mimeType: 'image/jpeg',
  size: 2_200_000,
  origin: 'upload',
  attachedAt: '2027-01-01T10:42:00.000Z',
  messageId: null,
  messageText: null,
  assetId: null,
  ...extra,
});

test("the person's newest message names the files it came with, and its words", () => {
  const input = {
    messages: [
      { id: 'm1', role: 'user', content: 'Hello' },
      {
        id: 'm2',
        role: 'user',
        content: [
          { type: 'text', text: "Here's the hero photo" },
          { type: 'image', source: { type: 'url', value: '/api/commerce/assistant-files/1197?for=assistant' }, metadata: { kaboo_id: '1197', kaboo_kind: 'file' } },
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

test('every file is listed with when it came, the message, and whether it is in the store', () => {
  const context = filesContext(
    [
      file(1197, { messageId: 'm2', messageText: "Here's the hero photo" }),
      file(1201, { name: 'products.xlsx', mimeType: 'application/vnd.ms-excel', size: 48_000, assetId: '88' }),
      file(1203, { name: 'banner.png', origin: 'made' }),
    ],
    'm2',
  );
  assert.equal(context.description, 'Files in this chat (3)');
  assert.match(context.value, /file 1197 · file-1197\.jpg · image\/jpeg, 2\.1 MB · attached 2027-01-01 10:42 UTC with the message "Here's the hero photo" · in this chat only · new, with this message/);
  assert.match(context.value, /file 1201 .* added to the store as asset 88/);
  assert.match(context.value, /file 1203 .* a picture you made/);
  assert.match(context.value, /eos files get --id <id>/);
});

test('a long chat names the newest 30 and counts the rest, so none is forgotten', () => {
  const context = filesContext(Array.from({ length: 45 }, (_, index) => file(index + 1)));
  assert.match(context.value, /\(15 older files: eos files list shows every one\)/);
  assert.doesNotMatch(context.value, /file 15 ·/);
  assert.match(context.value, /file 16 ·/);
  assert.match(context.value, /file 45 ·/);
});

test('a chat with no files says so, and that files stay for as long as the chat', () => {
  assert.match(filesContext([]).value, /none yet .* for as long as it exists/);
});
