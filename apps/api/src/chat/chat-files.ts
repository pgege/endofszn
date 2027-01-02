import type { RunAgentInput } from '@ag-ui/client';

/** A message part the dashboard attached a chat file with (kaboo-react's attachment metadata names the file). */
interface AttachmentPart {
  type?: string;
  text?: string;
  metadata?: { kaboo_id?: unknown; kaboo_kind?: unknown };
}

/**
 * The files the person's newest message came with, and its id and first words: the turn records them against that
 * message, so ~/files/index.md always says when and why each file arrived. None for a run a background result started.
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
