import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { filesIndex } from './chat-files';

const file = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: `file-${id}.jpg`,
  mimeType: 'image/jpeg',
  size: 1000,
  origin: 'upload',
  attachedAt: '2027-01-01T10:42:00.000Z',
  messageId: null,
  messageText: null,
  assetId: null,
  ...extra,
});

describe("the computer's file list", () => {
  it('lists every file with when it came, who put it there with which message, and whether it is in the store', () => {
    const { markdown, json } = filesIndex([file('1197', { messageId: 'm2', messageText: 'the hero photo' }), file('1203', { origin: 'made', assetId: '88' })]);
    assert.match(markdown, /file 1197: file-1197\.jpg \(image\/jpeg, 1000 bytes\), put in the chat 2027-01-01 10:42 UTC by the person, with the message "the hero photo"; in this chat only/);
    assert.match(markdown, /file 1203: .* by you \(a picture you made\); also in the store as asset 88/);
    assert.match(markdown, /eos files get --id <id>/);
    assert.deepEqual(JSON.parse(json)[0], { id: '1197', name: 'file-1197.jpg', mimeType: 'image/jpeg', size: 1000, attachedAt: '2027-01-01T10:42:00.000Z', attachedBy: 'person', message: 'the hero photo', assetId: null });
  });

  it('says when there are none', () => {
    assert.match(filesIndex([]).markdown, /No files yet\./);
  });
});
