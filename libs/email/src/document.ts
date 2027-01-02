import { z } from 'zod';

/**
 * One email design: sections of columns of blocks. People edit it in the dashboard's editor, the assistant edits the
 * same JSON with eos, and `render` turns it into HTML and plain text. Pictures are store Assets by id; colours are
 * brand tokens unless set explicitly, so a brand change restyles every email.
 */

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a six-digit hex colour such as #EA580C');
export const colour = z.union([z.enum(['token:primary', 'token:accent', 'token:text', 'token:muted', 'token:paper', 'token:surface']), hex]);
export type Colour = z.infer<typeof colour>;

const align = z.enum(['left', 'center', 'right']).default('left');

/** A run of text with simple marks. Text is plain (never HTML), so nothing a person or the assistant types can inject markup. */
export const span = z.strictObject({
  text: z.string(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  link: z.string().optional(),
});
export type Span = z.infer<typeof span>;

export const paragraph = z.strictObject({ kind: z.literal('paragraph'), spans: z.array(span) });
export const list = z.strictObject({ kind: z.enum(['bullets', 'numbers']), items: z.array(z.array(span)).min(1) });
export const richText = z.array(z.discriminatedUnion('kind', [paragraph, list])).min(1);
export type RichText = z.infer<typeof richText>;

export const blocks = {
  header: z.strictObject({ type: z.literal('header'), showName: z.boolean().default(true), align: align }),
  heading: z.strictObject({ type: z.literal('heading'), text: z.string().min(1), level: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1), align }),
  text: z.strictObject({ type: z.literal('text'), content: richText, align, colour: colour.optional() }),
  image: z.strictObject({ type: z.literal('image'), asset: z.string().min(1), alt: z.string(), link: z.string().optional(), width: z.number().int().min(40).max(600).optional(), align }),
  button: z.strictObject({ type: z.literal('button'), label: z.string().min(1), href: z.string().min(1), colour: colour.default('token:primary'), align }),
  divider: z.strictObject({ type: z.literal('divider') }),
  spacer: z.strictObject({ type: z.literal('spacer'), size: z.enum(['small', 'medium', 'large']).default('medium') }),
  social: z.strictObject({ type: z.literal('social'), links: z.array(z.strictObject({ label: z.string().min(1), href: z.string().min(1) })).min(1), align }),
  /** Data blocks: they show the event's own data and are locked in place in store emails. */
  orderSummary: z.strictObject({ type: z.literal('orderSummary') }),
  orderLinks: z.strictObject({ type: z.literal('orderLinks') }),
  /** A shipment: the carrier, the tracking number with a button to follow it, and what's in it. */
  shipment: z.strictObject({ type: z.literal('shipment') }),
  code: z.strictObject({ type: z.literal('code') }),
  eventDetails: z.strictObject({ type: z.literal('eventDetails') }),
  digestItems: z.strictObject({ type: z.literal('digestItems') }),
} as const;

export const block = z.discriminatedUnion('type', Object.values(blocks) as unknown as [typeof blocks.header, ...(typeof blocks)[keyof typeof blocks][]]);
export type Block = z.infer<typeof block>;
export type BlockType = Block['type'];
export const DATA_BLOCKS: BlockType[] = ['orderSummary', 'orderLinks', 'shipment', 'code', 'eventDetails', 'digestItems'];

export const column = z.strictObject({ width: z.number().min(10).max(100).optional(), blocks: z.array(block) });
export const section = z.strictObject({
  style: z.strictObject({ background: colour.optional(), padding: z.enum(['none', 'small', 'medium', 'large']).default('medium') }).default({ padding: 'medium' }),
  columns: z.array(column).min(1).max(3),
});

export const emailDocument = z.strictObject({
  version: z.literal(1),
  settings: z
    .strictObject({
      background: colour.default('token:paper'),
      contentBackground: colour.default('token:surface'),
      preheader: z.string().max(200).optional(),
    })
    .default({ background: 'token:paper', contentBackground: 'token:surface' }),
  sections: z.array(section).min(1),
});
export type EmailDocument = z.infer<typeof emailDocument>;
export type EmailDocumentInput = z.input<typeof emailDocument>;

/** A template: what an email says (subject, preheader) and how it looks (the document). */
export const emailTemplate = z.strictObject({
  subject: z.string().min(1).max(200),
  document: emailDocument,
});
export type EmailTemplate = z.infer<typeof emailTemplate>;

export interface DocumentProblem {
  path: string;
  message: string;
}

/** Validates a document, returning problems by path (`sections[1].columns[0].blocks[2].href`) instead of throwing. */
export function checkDocument(input: unknown): { document: EmailDocument; problems: [] } | { document: null; problems: DocumentProblem[] } {
  const result = emailDocument.safeParse(input);
  if (result.success) return { document: result.data, problems: [] };
  return {
    document: null,
    problems: result.error.issues.map(issue => ({
      path: issue.path.map((part, index) => (typeof part === 'number' ? `[${part}]` : `${index ? '.' : ''}${String(part)}`)).join(''),
      message: issue.message,
    })),
  };
}
