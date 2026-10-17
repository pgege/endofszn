import { type DesignDocument, type Section, SECTION_LIBRARY } from '@endofszn/storefront-design';

const PARTS: Record<string, string> = { header: 'Header', footer: 'Footer', announcement: 'Announcement bar' };

export function sectionsIn(document: DesignDocument, area: string): Section[] {
    if (area === 'home') return document.templates.home.sections;
    if (area === 'product') return document.templates.product.sections;
    if (area.startsWith('page:')) return document.pages.find(page => page.slug === area.slice(5))?.sections ?? [];
    return [];
}

export function describeSelection(document: DesignDocument | undefined, area: string, sectionId: string): string | null {
    if (PARTS[area]) return PARTS[area];
    if (!document) return null;
    const section = sectionsIn(document, area).find(item => item.id === sectionId);
    if (!section) return null;
    const heading = 'heading' in section.settings ? section.settings.heading : undefined;
    const page = area.startsWith('page:') ? document.pages.find(item => item.slug === area.slice(5)) : undefined;
    const where = area === 'home' ? 'the home page' : area === 'product' ? 'product pages' : `the ${page?.title ?? area.slice(5)} page`;
    return `${SECTION_LIBRARY[section.type].label}${heading ? ` “${heading}”` : ''} on ${where}`;
}

export function selectionPath(area: string, sectionId: string): string {
    return `/design/${encodeURIComponent(area)}/${encodeURIComponent(sectionId)}`;
}

export function selectionOf(pathname: string | undefined): { area: string; sectionId: string } | null {
    const match = pathname?.match(/\/design\/([^/]+)\/([^/]+)\/?$/);
    return match ? { area: decodeURIComponent(match[1]), sectionId: decodeURIComponent(match[2]) } : null;
}
