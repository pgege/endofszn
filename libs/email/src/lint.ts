import type { Block, BlockType, EmailTemplate, Span } from './document';
import { DATA_BLOCKS } from './document';
import { mergeTagsIn } from './merge-tags';

/** One problem the editor's Checks panel and `eos emails checks` show, with where it is and how to fix it. */
export interface Check {
  severity: 'error' | 'warning';
  path: string;
  message: string;
  fix: string;
}

export interface LintOptions {
  /** Merge tag paths this email may use; a tag outside them is an error. Prefixes count (`order` allows `order.code`). */
  allowedTags: string[];
  /** Data blocks this email may contain (an order email may show the order). */
  allowedDataBlocks: BlockType[];
  /** Marketing email must show the store's postal address. */
  marketing?: { businessAddress: string | null };
  /** The rendered HTML, to check its size. */
  html?: string;
}

const UNSAFE_LINK = /^\s*(javascript|data|vbscript):/i;
const GMAIL_CLIP_BYTES = 102 * 1024;

function spansOf(block: Block): Span[] {
  if (block.type === 'text') return block.content.flatMap(part => (part.kind === 'paragraph' ? part.spans : part.items.flat()));
  return [];
}

function textsOf(block: Block): Array<{ field: string; value: string }> {
  switch (block.type) {
    case 'heading':
      return [{ field: 'text', value: block.text }];
    case 'button':
      return [
        { field: 'label', value: block.label },
        { field: 'href', value: block.href },
      ];
    case 'image':
      return [{ field: 'alt', value: block.alt }, ...(block.link ? [{ field: 'link', value: block.link }] : [])];
    case 'text':
      return spansOf(block).flatMap((span, index) => [{ field: `spans[${index}].text`, value: span.text }, ...(span.link ? [{ field: `spans[${index}].link`, value: span.link }] : [])]);
    case 'social':
      return block.links.flatMap((link, index) => [{ field: `links[${index}].label`, value: link.label }, { field: `links[${index}].href`, value: link.href }]);
    default:
      return [];
  }
}

export function lint(template: EmailTemplate, options: LintOptions): Check[] {
  const checks: Check[] = [];
  const allowed = (path: string) => options.allowedTags.some(tag => path === tag || path.startsWith(`${tag}.`));
  const tagChecks = (path: string, value: string) => {
    for (const tag of mergeTagsIn(value)) {
      if (!allowed(tag.path)) checks.push({ severity: 'error', path, message: `Unknown merge tag {{${tag.path}}}`, fix: `Use one of: ${options.allowedTags.map(t => `{{${t}}}`).join(', ')}` });
    }
  };

  tagChecks('subject', template.subject);
  if (template.subject.length > 78) checks.push({ severity: 'warning', path: 'subject', message: `The subject is ${template.subject.length} characters; inboxes cut it off around 60–78`, fix: 'Shorten it to say the main point first' });
  if (template.document.settings.preheader) tagChecks('settings.preheader', template.document.settings.preheader);

  template.document.sections.forEach((section, s) =>
    section.columns.forEach((column, c) =>
      column.blocks.forEach((block, b) => {
        const where = `sections[${s}].columns[${c}].blocks[${b}]`;
        if (DATA_BLOCKS.includes(block.type) && !options.allowedDataBlocks.includes(block.type)) {
          checks.push({ severity: 'error', path: where, message: `A ${block.type} block can't be used in this email`, fix: `Remove it; this email can show: ${options.allowedDataBlocks.join(', ') || 'no data blocks'}` });
        }
        if (block.type === 'image' && !block.alt.trim()) checks.push({ severity: 'error', path: `${where}.alt`, message: 'The picture has no description (alt text)', fix: 'Describe the picture for people who can’t see it, such as "A tray of hot cross buns"' });
        for (const { field, value } of textsOf(block)) {
          tagChecks(`${where}.${field}`, value);
          if ((field.endsWith('href') || field.endsWith('link')) && UNSAFE_LINK.test(value)) checks.push({ severity: 'error', path: `${where}.${field}`, message: 'This link isn’t allowed in email', fix: 'Use an https:// address, a mailto: address, or a dashboard path' });
        }
      }),
    ),
  );

  if (options.marketing && !options.marketing.businessAddress?.trim()) {
    checks.push({ severity: 'error', path: 'footer', message: 'Marketing email must show the store’s postal address', fix: 'Add the business address in Settings > Store' });
  }
  if (options.html && Buffer.byteLength(options.html) > GMAIL_CLIP_BYTES) {
    checks.push({ severity: 'warning', path: 'document', message: `The email is ${Math.round(Buffer.byteLength(options.html) / 1024)} KB; Gmail cuts off emails over 102 KB`, fix: 'Remove some blocks or shorten the text' });
  }
  return checks;
}
