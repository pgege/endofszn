import type { RunAgentInput } from '@ag-ui/client';
import type { ChatFile } from '../commerce/commerce.client';

/** How many files the turn's list names one by one; older ones are counted and one `eos files list` away. */
const SHOWN = 30;

/** A message part the dashboard attached a chat file with (kaboo-react's attachment metadata names the file). */
interface AttachmentPart {
  type?: string;
  text?: string;
  metadata?: { kaboo_id?: unknown; kaboo_kind?: unknown };
}

/**
 * The files the person's newest message came with, and its id and first words: the turn records them against that
 * message, so the assistant always knows when and why each file arrived. None for a run a background result started.
 */
export function attachedWith(input: RunAgentInput): { id: string; text: string; files: string[] } | undefined {
  const message = [...input.messages].reverse().find(item => item.role === 'user' && !item.id.startsWith('event:'));
  if (!message || !Array.isArray(message.content)) return undefined;
  const parts = message.content as AttachmentPart[];
  const files = parts.filter(part => part.metadata?.kaboo_kind === 'file' && typeof part.metadata.kaboo_id === 'string').map(part => String(part.metadata!.kaboo_id));
  if (!files.length) return undefined;
  const text = parts
    .filter(part => part.type === 'text' && typeof part.text === 'string')
    .map(part => part.text)
    .join(' ');
  return { id: message.id, text, files };
}

const when = (iso: string) => new Date(iso).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

const size = (bytes: number) => (bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

function describe(file: ChatFile, thisMessage: string | undefined): string {
  const origin =
    file.origin === 'upload'
      ? `attached ${when(file.attachedAt)}${file.messageText ? ` with the message "${file.messageText.slice(0, 80)}"` : ''}`
      : `${file.origin === 'made' ? 'a picture you made' : file.origin === 'screenshot' ? 'a screenshot you kept' : 'added by you from your computer'} ${when(file.attachedAt)}`;
  const place = file.assetId ? `added to the store as asset ${file.assetId}` : 'in this chat only';
  const fresh = thisMessage && file.messageId === thisMessage ? ' · new, with this message' : '';
  return `- file ${file.id} · ${file.name} · ${file.mimeType}, ${size(file.size)} · ${origin} · ${place}${fresh}`;
}

/**
 * The chat's files as context for every turn, rebuilt from commerce each time (never from the conversation's history),
 * so however long the chat, resumed or compacted, the assistant knows every file it has and where it is.
 */
export function filesContext(files: ChatFile[], thisMessage?: string): { description: string; value: string } {
  const shown = files.slice(-SHOWN);
  const older = files.length - shown.length;
  const lines = files.length
    ? [
        ...(older ? [`(${older} older file${older === 1 ? '' : 's'}: eos files list shows every one)`] : []),
        ...shown.map(file => describe(file, thisMessage)),
        'Read a file in your computer: eos files get --id <id> (into ~/files; ~/files/index.md lists them all). A file added to the store is also a store asset, reachable from any chat with eos assets list and eos assets get --id <asset id>.',
      ]
    : ['none yet (files the person attaches, and files you add with eos files add, stay in this chat for as long as it exists)'];
  return { description: `Files in this chat (${files.length})`, value: lines.join('\n') };
}
