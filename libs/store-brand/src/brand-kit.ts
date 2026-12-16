import { FontName } from './brand';

export interface BrandKit {
    name: string | null;
    description: string | null;
    colors: string[];
    neutrals: string[];
    fonts: string[];
    suggestedFonts: { heading: FontName; body: FontName };
    logo: string | null;
    images: string[];
    stylesheets: string[];
}

const TAG = (name: string) => new RegExp(`<${name}\\b[^>]*>`, 'gi');
const ATTRIBUTE = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
const GENERIC_FONTS = new Set([
    'serif',
    'sans-serif',
    'monospace',
    'cursive',
    'fantasy',
    'system-ui',
    'ui-sans-serif',
    'ui-serif',
    'ui-monospace',
    'ui-rounded',
    '-apple-system',
    'blinkmacsystemfont',
    'segoe ui',
    'roboto',
    'helvetica neue',
    'helvetica',
    'arial',
    'noto sans',
    'apple color emoji',
    'segoe ui emoji',
    'segoe ui symbol',
    'noto color emoji',
    'inherit',
    'initial',
    'unset',
    'var',
]);
const SERIF = /serif|georgia|times|garamond|playfair|merriweather|lora|baskerville|caslon|didot|bodoni|crimson|libre|cormorant|spectral|fraunces|dm serif/i;
const ROUNDED = /rounded|nunito|quicksand|varela|comfortaa|fredoka|baloo/i;
const MONO = /mono|code|courier|consolas|menlo/i;

function attributes(tag: string): Record<string, string> {
    const found: Record<string, string> = {};
    for (const match of tag.matchAll(ATTRIBUTE)) {
        found[match[1].toLowerCase()] = (match[2] ?? match[3] ?? match[4] ?? '').trim();
    }
    return found;
}

const decode = (text: string) =>
    text
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/\s+/g, ' ')
        .trim();

function absolute(url: string | undefined, base: string): string | null {
    if (!url || url.startsWith('data:')) return null;
    try {
        const resolved = new URL(url, base);
        return resolved.protocol === 'https:' || resolved.protocol === 'http:' ? resolved.toString() : null;
    } catch {
        return null;
    }
}

function hexOf(value: string): string | null {
    const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(value);
    if (short) return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toUpperCase();
    if (/^#[0-9a-f]{6}$/i.test(value)) return value.toUpperCase();
    const rgb = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(value);
    if (rgb) {
        const alpha = rgb[4] === undefined ? 1 : rgb[4].endsWith('%') ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4]);
        if (alpha < 0.5) return null;
        return `#${[rgb[1], rgb[2], rgb[3]].map(part => Math.min(255, Number(part)).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
    }
    return null;
}

function saturation(hex: string): number {
    const n = parseInt(hex.slice(1), 16);
    const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(channel => channel / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    return max === 0 ? 0 : (max - min) / max;
}

function ranked(counts: Map<string, number>, limit: number): string[] {
    return [...counts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, limit)
        .map(([value]) => value);
}

function fontFor(fonts: string[], fallback: FontName): FontName {
    const first = fonts[0];
    if (!first) return fallback;
    if (/^inter\b/i.test(first)) return 'Inter';
    if (MONO.test(first)) return 'Monospace';
    if (ROUNDED.test(first)) return 'Rounded';
    if (SERIF.test(first)) return 'Georgia';
    return 'System UI';
}

export function brandKitFrom(html: string, css: string[], baseUrl: string): BrandKit {
    const metas = [...html.matchAll(TAG('meta'))].map(match => attributes(match[0]));
    const meta = (...keys: string[]) => {
        for (const key of keys) {
            const found = metas.find(item => (item.property ?? item.name)?.toLowerCase() === key);
            if (found?.content) return decode(found.content);
        }
        return null;
    };
    const links = [...html.matchAll(TAG('link'))].map(match => attributes(match[0]));
    const images = [...html.matchAll(TAG('img'))].map(match => attributes(match[0]));
    const title = /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1];

    const styles = [
        ...css,
        ...[...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map(match => match[1]),
        ...[...html.matchAll(/\sstyle\s*=\s*"([^"]*)"/gi)].map(match => match[1]),
    ].join('\n');

    const colors = new Map<string, number>();
    const neutrals = new Map<string, number>();
    const count = (value: string, weight: number) => {
        const hex = hexOf(value.trim());
        if (!hex) return;
        const target = saturation(hex) < 0.12 ? neutrals : colors;
        target.set(hex, (target.get(hex) ?? 0) + weight);
    };
    const theme = meta('theme-color');
    if (theme) count(theme, 20);
    for (const match of styles.matchAll(/--[\w-]*(?:primary|brand|accent|main)[\w-]*\s*:\s*(#[0-9a-f]{3,6}\b|rgba?\([^)]*\))/gi)) count(match[1], 8);
    for (const match of styles.matchAll(/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|rgba?\([^)]*\)/gi)) count(match[0], 1);

    const fonts = new Map<string, number>();
    for (const match of styles.matchAll(/font-family\s*:\s*([^;}{]+)/gi)) {
        const family = match[1]
            .split(',')
            .map(part => part.replace(/!important/i, '').replace(/["']/g, '').trim())
            .find(part => part && !GENERIC_FONTS.has(part.toLowerCase()) && !part.startsWith('var('));
        if (family) fonts.set(family, (fonts.get(family) ?? 0) + 1);
    }
    for (const link of links) {
        const href = link.href ?? '';
        if (/fonts\.googleapis\.com/.test(href)) {
            for (const family of href.matchAll(/family=([^&:]+)/g)) {
                const name = decodeURIComponent(family[1].replace(/\+/g, ' '));
                fonts.set(name, (fonts.get(name) ?? 0) + 5);
            }
        }
    }
    const fontList = ranked(fonts, 6);

    const isLogo = (item: Record<string, string>) => /logo/i.test(`${item.class ?? ''} ${item.id ?? ''} ${item.alt ?? ''} ${item.src ?? ''}`);
    const touchIcon = links.find(link => /apple-touch-icon/i.test(link.rel ?? ''));
    const icon = links.find(link => /\bicon\b/i.test(link.rel ?? '') && !/mask/i.test(link.rel ?? ''));
    const logo =
        absolute(images.find(isLogo)?.src, baseUrl) ?? absolute(touchIcon?.href, baseUrl) ?? absolute(meta('og:image') ?? undefined, baseUrl) ?? absolute(icon?.href, baseUrl);

    const pictures = new Set<string>();
    const ogImage = absolute(meta('og:image', 'twitter:image') ?? undefined, baseUrl);
    if (ogImage) pictures.add(ogImage);
    for (const image of images) {
        if (pictures.size >= 6) break;
        const width = Number(image.width ?? 0);
        const src = absolute(image.src ?? image['data-src'] ?? image.srcset?.split(/\s+/)[0], baseUrl);
        if (!src || isLogo(image) || /\.svg(\?|$)/i.test(src) || (width > 0 && width < 200)) continue;
        pictures.add(src);
    }

    return {
        name: meta('og:site_name', 'application-name') ?? (title ? decode(title) : null),
        description: meta('description', 'og:description'),
        colors: ranked(colors, 6),
        neutrals: ranked(neutrals, 4),
        fonts: fontList,
        suggestedFonts: { heading: fontFor(fontList, 'Inter'), body: fontFor(fontList.length > 1 ? fontList.slice(1) : fontList, 'Inter') },
        logo,
        images: [...pictures],
        stylesheets: links
            .filter(link => /stylesheet/i.test(link.rel ?? ''))
            .map(link => absolute(link.href, baseUrl))
            .filter((href): href is string => !!href && !/fonts\.googleapis\.com/.test(href))
            .slice(0, 4),
    };
}

/** What a page shows once a browser has rendered it, collected in the page (see the web plugin's page renderer). */
export interface RenderedPage {
    url: string;
    name: string | null;
    description: string | null;
    /** Computed colours (any CSS colour) with how much of the screen, text or buttons they cover. */
    colors: Array<[string, number]>;
    /** Computed font-family lists of the headings, and of body text and links, one entry per element. */
    headingFonts: string[];
    bodyFonts: string[];
    /** The logo picture's address, found in the page header. */
    logo: string | null;
    /** The largest pictures on the page, largest first. */
    images: string[];
}

function familyOf(fontFamily: string): string | null {
    return (
        fontFamily
            .split(',')
            .map(part => part.replace(/["']/g, '').trim())
            .find(part => part && !GENERIC_FONTS.has(part.toLowerCase())) ?? null
    );
}

function rankedFamilies(lists: string[]): string[] {
    const counts = new Map<string, number>();
    for (const list of lists) {
        const family = familyOf(list);
        if (family) counts.set(family, (counts.get(family) ?? 0) + 1);
    }
    return ranked(counts, 3);
}

/**
 * The brand kit from a rendered page: the colours people actually see (weighted by area, text and buttons), the fonts
 * the headings and text actually use, and the logo from the header. Sites built by JavaScript work, unlike
 * brandKitFrom, which reads the page's code.
 */
export function brandKitFromRendered(page: RenderedPage): BrandKit {
    const colors = new Map<string, number>();
    const neutrals = new Map<string, number>();
    for (const [value, weight] of page.colors) {
        const hex = hexOf(value.trim());
        if (!hex || !(weight > 0)) continue;
        const target = saturation(hex) < 0.12 ? neutrals : colors;
        target.set(hex, (target.get(hex) ?? 0) + weight);
    }
    const heading = rankedFamilies(page.headingFonts);
    const body = rankedFamilies(page.bodyFonts);
    const fonts = [...new Set([...heading, ...body])].slice(0, 6);
    const logo = absolute(page.logo ?? undefined, page.url);
    return {
        name: page.name,
        description: page.description,
        colors: ranked(colors, 6),
        neutrals: ranked(neutrals, 4),
        fonts,
        suggestedFonts: { heading: fontFor(heading.length ? heading : body, 'Inter'), body: fontFor(body.length ? body : heading, 'Inter') },
        logo,
        images: [...new Set(page.images.map(image => absolute(image, page.url)).filter((image): image is string => !!image && image !== logo))].slice(0, 6),
        stylesheets: [],
    };
}
