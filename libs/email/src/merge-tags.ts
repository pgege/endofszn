/**
 * Merge tags put per-email values into text: `{{contact.firstName | "there"}}` is the contact's first name, or
 * "there" when it's empty. In campaign batches the renderer writes Mailgun's recipient variables instead
 * (`%recipient.contact_firstName%`), so one rendering serves up to 1,000 people.
 */
const TAG = /\{\{\s*([a-zA-Z][\w]*(?:\.[a-zA-Z][\w]*)*)\s*(?:\|\s*"([^"]*)")?\s*\}\}/g;

export type MergeMode = 'values' | 'mailgun';

export interface MergeTag {
  path: string;
  fallback: string | null;
}

export function mergeTagsIn(text: string): MergeTag[] {
  return [...text.matchAll(TAG)].map(match => ({ path: match[1], fallback: match[2] ?? null }));
}

export function lookup(data: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((value, key) => (value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined), data);
}

/** The Mailgun recipient-variable name for a tag path. */
export const recipientVariable = (path: string) => path.replace(/\./g, '_');

export function applyMergeTags(text: string, data: Record<string, unknown>, mode: MergeMode = 'values', recipientPaths: string[] = []): string {
  return text.replace(TAG, (_match, path: string, fallback?: string) => {
    if (mode === 'mailgun' && recipientPaths.some(prefix => path === prefix || path.startsWith(`${prefix}.`))) return `%recipient.${recipientVariable(path)}%`;
    const value = lookup(data, path);
    return value === undefined || value === null || value === '' ? (fallback ?? '') : String(value);
  });
}
