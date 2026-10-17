import { z } from 'zod';
import { link, ref, REF_KINDS, RefKind, Section, SECTION_LIBRARY, sectionSchema } from './sections';
import { tokensSchema } from './tokens';

const navLink = z.strictObject({ label: z.string().trim().min(1).max(30), link });

export const headerSchema = z.strictObject({
    logo: ref('asset').optional().describe('Shown instead of the store name'),
    announcement: z
        .strictObject({ text: z.string().trim().min(1).max(120), link: link.optional() })
        .optional()
        .describe('A thin bar above the header'),
    links: z.array(navLink).max(6).default([]).describe('Navigation beside the store name'),
});

export const footerSchema = z.strictObject({
    text: z.string().trim().max(300).optional(),
    links: z.array(navLink).max(12).default([]),
});

const sections = z.array(sectionSchema).max(20);

export const pageSchema = z.strictObject({
    slug: z
        .string()
        .max(60)
        .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Page slugs are lowercase words joined by dashes')
        .describe('The page lives at /pages/<slug>'),
    title: z.string().trim().min(1).max(80),
    sections: sections.min(1, 'A page needs at least one section'),
});

export const designDocumentSchema = z
    .strictObject({
        tokens: tokensSchema,
        header: headerSchema.default({ links: [] }),
        footer: footerSchema.default({ links: [] }),
        templates: z.strictObject({
            home: z.strictObject({ sections: sections.min(1, 'The home page needs at least one section') }).describe('The home page'),
            product: z
                .strictObject({ sections: sections.default([]) })
                .default({ sections: [] })
                .describe('Sections under the product details, on every product page'),
        }),
        pages: z.array(pageSchema).max(20).default([]),
        notes: z.string().max(5000).default('').describe('The brief and the design decisions, so later edits stay consistent'),
    })
    .superRefine((design, issues) => {
        const ids = new Set<string>();
        for (const [path, list] of sectionLists(design)) {
            list.forEach((section, index) => {
                if (ids.has(section.id)) {
                    issues.addIssue({ code: 'custom', path: [...path, index, 'id'], message: `The section id "${section.id}" is used twice` });
                }
                ids.add(section.id);
            });
        }
        const slugs = new Set<string>();
        design.pages.forEach((page, index) => {
            if (slugs.has(page.slug)) {
                issues.addIssue({ code: 'custom', path: ['pages', index, 'slug'], message: `Two pages use /pages/${page.slug}` });
            }
            slugs.add(page.slug);
        });
    });

export type DesignDocument = z.output<typeof designDocumentSchema>;
export type DesignDocumentInput = z.input<typeof designDocumentSchema>;
export type DesignPage = DesignDocument['pages'][number];

function sectionLists(design: Pick<DesignDocument, 'templates' | 'pages'>): Array<[Array<string | number>, Section[]]> {
    return [
        [['templates', 'home', 'sections'], design.templates.home.sections],
        [['templates', 'product', 'sections'], design.templates.product.sections],
        ...design.pages.map((page, index): [Array<string | number>, Section[]] => [['pages', index, 'sections'], page.sections]),
    ];
}

export const DEFAULT_DESIGN: DesignDocument = designDocumentSchema.parse({
    tokens: { color: { primary: { $value: '#EA580C' } } },
    templates: { home: { sections: [{ id: 'catalog', type: 'catalog', settings: {} }] } },
});

const pathText = (path: PropertyKey[]) =>
    path.reduce<string>((text, part) => (typeof part === 'number' ? `${text}[${part}]` : text ? `${text}.${String(part)}` : String(part)), '');

export function parseDesign(input: unknown): { design: DesignDocument; errors: [] } | { design: null; errors: string[] } {
    const result = designDocumentSchema.safeParse(input);
    if (result.success) {
        return { design: result.data, errors: [] };
    }
    return { design: null, errors: result.error.issues.slice(0, 8).map(issue => (issue.path.length ? `${pathText(issue.path)}: ${issue.message}` : issue.message)) };
}

const REF_PATTERN = new RegExp(`^(${REF_KINDS.join('|')}):([A-Za-z0-9-]{1,40})$`);

export function designRefs(design: DesignDocument): Record<RefKind, string[]> {
    const found: Record<RefKind, Set<string>> = { asset: new Set(), collection: new Set(), product: new Set() };
    const visit = (value: unknown): void => {
        if (typeof value === 'string') {
            const match = REF_PATTERN.exec(value);
            if (match) found[match[1] as RefKind].add(match[2]);
        } else if (Array.isArray(value)) {
            value.forEach(visit);
        } else if (value && typeof value === 'object') {
            Object.values(value).forEach(visit);
        }
    };
    visit([design.header, design.footer, design.templates, design.pages]);
    return { asset: [...found.asset], collection: [...found.collection], product: [...found.product] };
}

export const refId = (value: string) => value.slice(value.indexOf(':') + 1);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function sectionName(section: Section): string {
    const heading = 'heading' in section.settings ? section.settings.heading : undefined;
    return `${SECTION_LIBRARY[section.type].label}${heading ? ` “${heading}”` : ''}`;
}

function sectionChanges(where: string, before: Section[], after: Section[]): string[] {
    const changes: string[] = [];
    const old = new Map(before.map(section => [section.id, section]));
    const now = new Map(after.map(section => [section.id, section]));
    for (const section of after) {
        const previous = old.get(section.id);
        if (!previous) {
            changes.push(`${where}: added ${sectionName(section)}`);
        } else if (previous.type !== section.type) {
            changes.push(`${where}: replaced ${sectionName(previous)} with ${sectionName(section)}`);
        } else {
            const was = previous.settings as Record<string, unknown>;
            const is = section.settings as Record<string, unknown>;
            const fields = [...new Set([...Object.keys(was), ...Object.keys(is)])].filter(field => !same(was[field], is[field]));
            if (fields.length) changes.push(`${where}: ${sectionName(section)} (${fields.join(', ')})`);
        }
    }
    for (const section of before) {
        if (!now.has(section.id)) changes.push(`${where}: removed ${sectionName(section)}`);
    }
    const kept = after.filter(section => old.has(section.id)).map(section => section.id);
    if (!same(kept, before.filter(section => now.has(section.id)).map(section => section.id))) {
        changes.push(`${where}: reordered sections`);
    }
    return changes;
}

export function designChanges(before: DesignDocument, after: DesignDocument): string[] {
    const changes: string[] = [];
    if (!same(before.tokens.color, after.tokens.color)) changes.push('Brand colours');
    if (!same(before.tokens.font, after.tokens.font)) changes.push('Fonts');
    if (!same(before.tokens.radius, after.tokens.radius)) changes.push('Corner rounding');
    if (!same(before.header.logo, after.header.logo)) changes.push('Logo');
    if (!same(before.header.announcement, after.header.announcement)) changes.push('Announcement bar');
    if (!same(before.header.links, after.header.links)) changes.push('Header links');
    if (!same(before.footer, after.footer)) changes.push('Footer');
    changes.push(...sectionChanges('Home page', before.templates.home.sections, after.templates.home.sections));
    changes.push(...sectionChanges('Product pages', before.templates.product.sections, after.templates.product.sections));
    const oldPages = new Map(before.pages.map(page => [page.slug, page]));
    for (const page of after.pages) {
        const previous = oldPages.get(page.slug);
        if (!previous) {
            changes.push(`Added the page ${page.title} (/pages/${page.slug})`);
            continue;
        }
        if (previous.title !== page.title) changes.push(`Renamed /pages/${page.slug} to ${page.title}`);
        changes.push(...sectionChanges(`Page ${page.title}`, previous.sections, page.sections));
    }
    const slugs = new Set(after.pages.map(page => page.slug));
    for (const page of before.pages) {
        if (!slugs.has(page.slug)) changes.push(`Removed the page ${page.title} (/pages/${page.slug})`);
    }
    if (before.notes !== after.notes) changes.push('Design notes');
    return changes;
}

export function designJsonSchema(): Record<string, unknown> {
    return z.toJSONSchema(designDocumentSchema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
}

export function sectionJsonSchemas() {
    return Object.entries(SECTION_LIBRARY).map(([type, section]) => ({
        type,
        label: section.label,
        description: section.description,
        schema: z.toJSONSchema(section.settings, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>,
    }));
}
