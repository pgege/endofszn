import type { ChatFile } from './commerce.client';

/** Where the chat's file list lives in each computer, beside the copies `eos files get` downloads. */
export const FILES_INDEX = '/home/agent/files/index.md';
export const FILES_INDEX_JSON = '/home/agent/files/index.json';

const when = (iso: string) => new Date(iso).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

function origin(file: ChatFile): string {
  if (file.origin === 'upload') return file.messageText ? `the person, with the message "${file.messageText}"` : 'the person';
  return file.origin === 'made' ? 'you (a picture you made)' : file.origin === 'screenshot' ? 'you (a screenshot)' : 'you (from your computer)';
}

/**
 * The chat's files as the computer shows them: a readable list and the same as JSON, every file however old (the
 * files themselves download with `eos files get --id <id>`, since they can be 500 MB).
 */
export function filesIndex(files: ChatFile[]): { markdown: string; json: string } {
  const rows = files.map(
    file =>
      `- file ${file.id}: ${file.name} (${file.mimeType}, ${file.size} bytes), put in the chat ${when(file.attachedAt)} by ${origin(file)}; ${
        file.assetId ? `also in the store as asset ${file.assetId}` : 'in this chat only'
      }`,
  );
  const markdown = [
    '# Files in this chat',
    '',
    'Everything the person attached and you added stays in this chat for as long as it exists. Download one with',
    '`eos files get --id <id>` (it lands in ~/files). Files in the store are reachable from any chat: `eos assets list`.',
    '',
    ...(rows.length ? rows : ['No files yet.']),
    '',
  ].join('\n');
  const json = `${JSON.stringify(
    files.map(file => ({ id: file.id, name: file.name, mimeType: file.mimeType, size: file.size, attachedAt: file.attachedAt, attachedBy: file.origin === 'upload' ? 'person' : 'assistant', message: file.messageText, assetId: file.assetId })),
    null,
    2,
  )}\n`;
  return { markdown, json };
}
