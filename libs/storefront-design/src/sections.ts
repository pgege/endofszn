import { z } from 'zod';

export const REF_KINDS = ['asset', 'collection', 'product'] as const;
export type RefKind = (typeof REF_KINDS)[number];

export const ref = (kind: RefKind) =>
    z
        .string()
        .regex(new RegExp(`^${kind}:[A-Za-z0-9-]{1,40}$`), `Use a ${kind} reference such as ${kind}:12`)
        .describe(`A ${kind} of this store, as "${kind}:<id>"`);

export const link = z
    .string()
    .trim()
    .max(500)
    .refine(
        value => /^\/(?!\/)/.test(value) || /^https:\/\/\S+$/.test(value) || /^mailto:[^\s@/?#]+@[^\s@/?#]+\.[a-z]{2,}$/i.test(value),
        'Use a page on the store starting with /, a full https:// address, or mailto: with an email address',
    )
    .describe('A page on the store starting with /, such as /pages/about, a full https:// address, or mailto:<email address>');

const text = (max: number) => z.string().trim().max(max);
const required = (max: number) => text(max).min(1);

const button = {
    buttonLabel: text(30).optional(),
    buttonLink: link.optional(),
};
const bothOrNeither = (settings: { buttonLabel?: string; buttonLink?: string }) => !settings.buttonLabel === !settings.buttonLink;
const buttonCheck = { message: 'A button needs both a label and a link', path: ['buttonLink'] };

export const heroSettings = z
    .strictObject({
        heading: required(80),
        text: text(240).optional(),
        image: ref('asset').optional(),
        ...button,
        align: z.enum(['left', 'center']).default('center'),
    })
    .refine(bothOrNeither, buttonCheck);

export const featuredCollectionSettings = z.strictObject({
    heading: text(80).optional().describe("Defaults to the collection's name"),
    collection: ref('collection'),
    limit: z.number().int().min(2).max(12).default(4),
    viewAll: z.boolean().default(true).describe('Show a link to the whole collection'),
});

export const collectionListSettings = z.strictObject({
    heading: text(80).optional(),
    collections: z.array(ref('collection')).min(1).max(6),
});

export const imageWithTextSettings = z
    .strictObject({
        image: ref('asset'),
        imageAlt: text(150).optional().describe('What the image shows, for people using screen readers; leave it out if the image is only decoration'),
        heading: required(80),
        text: text(600).optional(),
        ...button,
        imagePosition: z.enum(['left', 'right']).default('left'),
    })
    .refine(bothOrNeither, buttonCheck);

export const richTextSettings = z.strictObject({
    heading: text(80).optional(),
    text: required(2000).describe('Plain text; blank lines start new paragraphs'),
    align: z.enum(['left', 'center']).default('left'),
});

export const catalogSettings = z.strictObject({
    heading: text(80).optional().describe("Defaults to the store's name"),
    search: z.boolean().default(true),
    collectionFilter: z.boolean().default(true).describe('Buttons to filter by top-level collection'),
});

export const SECTION_LIBRARY = {
    hero: { label: 'Hero', description: 'A large banner with a heading, a short text, an optional image and a button.', settings: heroSettings },
    'featured-collection': {
        label: 'Featured collection',
        description: "A row of a collection's products, with a link to the whole collection.",
        settings: featuredCollectionSettings,
    },
    'collection-list': { label: 'Collection list', description: 'Up to 6 collections as cards with their images.', settings: collectionListSettings },
    'image-with-text': { label: 'Image with text', description: 'An image beside a heading, text and an optional button.', settings: imageWithTextSettings },
    'rich-text': { label: 'Rich text', description: 'A heading and paragraphs, such as a story or a policy.', settings: richTextSettings },
    catalog: { label: 'Catalog', description: "The store's products with search and collection filters.", settings: catalogSettings },
} as const;

export type SectionType = keyof typeof SECTION_LIBRARY;

export const sectionId = z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'Section ids are 1 to 40 lowercase letters, numbers and dashes')
    .describe('Stable and unique in the design, so edits and the activity log can name the section');

export const sectionSchema = z.discriminatedUnion(
    'type',
    [
        z.strictObject({ id: sectionId, type: z.literal('hero'), settings: heroSettings }),
        z.strictObject({ id: sectionId, type: z.literal('featured-collection'), settings: featuredCollectionSettings }),
        z.strictObject({ id: sectionId, type: z.literal('collection-list'), settings: collectionListSettings }),
        z.strictObject({ id: sectionId, type: z.literal('image-with-text'), settings: imageWithTextSettings }),
        z.strictObject({ id: sectionId, type: z.literal('rich-text'), settings: richTextSettings }),
        z.strictObject({ id: sectionId, type: z.literal('catalog'), settings: catalogSettings }),
    ],
    { error: () => `Use a section type from the library: ${Object.keys(SECTION_LIBRARY).join(', ')}` },
);

export type Section = z.infer<typeof sectionSchema>;
export type SectionOf<T extends SectionType> = Extract<Section, { type: T }>;
