/** The SEO review of a built storefront and the files publishing adds (sitemap, robots), as the studio did them. */
import { isPlaceholderProduct } from './page-checks';

export interface Finding {
  path: string;
  problem: string;
}

export interface SeoReview {
  /** Every rendered page's route. */
  pages: string[];
  /** The routes that belong in the sitemap (not noindex, not the cart). */
  indexable: string[];
  problems: Finding[];
  warnings: Finding[];
}

/** The route a built file renders (`products/tee/index.html` → `/products/tee`), or null for anything else. */
export function pagePathOf(file: string): string | null {
  if (file === 'index.html') return '/';
  if (!file.endsWith('/index.html')) return null;
  return `/${file.slice(0, -'/index.html'.length)}`;
}

const attribute = (html: string, pattern: RegExp) => pattern.exec(html)?.[1]?.trim() ?? '';

/** Compares dotted versions numerically: negative when a < b. */
export function compareVersions(a: string, b: string): number {
  const left = a.split('.').map(part => parseInt(part, 10) || 0);
  const right = b.split('.').map(part => parseInt(part, 10) || 0);
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference) return difference;
  }
  return 0;
}

/** The kit adds canonical URLs from 1.1.0, so a missing one is a problem only from there on. */
export function kitAddsCanonical(packageJson: Buffer | undefined, kitPackage: string): boolean {
  const range = (JSON.parse(packageJson?.toString('utf8') ?? '{}') as { dependencies?: Record<string, string> }).dependencies?.[kitPackage] ?? '0.0.0';
  return compareVersions(range.replace(/^[\^~]/, ''), '1.1.0') >= 0;
}

export function seoReview(files: Map<string, Buffer>, options: { canonical: boolean }): SeoReview {
  const review: SeoReview = { pages: [], indexable: [], problems: [], warnings: [] };
  for (const [file, bytes] of files) {
    const route = pagePathOf(file);
    if (!route) continue;
    const html = bytes.toString('utf8');
    review.pages.push(route);
    const noindex = /<meta name="robots" content="[^"]*noindex/.test(html);
    if (!noindex && route !== '/cart') review.indexable.push(route);
    if (!attribute(html, /<title>([^<]*)<\/title>/)) review.problems.push({ path: route, problem: 'has no title' });
    if (!attribute(html, /<meta name="description" content="([^"]*)"/)) review.warnings.push({ path: route, problem: 'has no description' });
    if (!noindex && route !== '/cart' && !attribute(html, /<link rel="canonical" href="([^"]*)"/)) {
      (options.canonical ? review.problems : review.warnings).push({ path: route, problem: options.canonical ? 'has no canonical URL' : 'has no canonical URL (the kit adds one from version 1.1.0)' });
    }
    if (route.startsWith('/products/') && !isPlaceholderProduct(route) && !/<script type="application\/ld\+json">[^<]*"@type":"Product"/.test(html)) review.problems.push({ path: route, problem: 'has no product JSON-LD' });
  }
  if (!files.has('__spa-fallback.html')) review.problems.push({ path: '/', problem: "has no app shell for pages that aren't rendered yet" });
  review.pages.sort();
  review.indexable.sort();
  return review;
}

const escapeXml = (value: string) => value.replace(/[<>&'"]/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[char]!);

export function sitemapXml(siteUrl: string, routes: string[]): string {
  const urls = routes.map(route => `  <url><loc>${escapeXml(`${siteUrl}${route === '/' ? '/' : route}`)}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function robotsTxt(siteUrl: string): string {
  return `User-agent: *\nAllow: /\nDisallow: /cart\n\nSitemap: ${siteUrl}/sitemap.xml\n`;
}

/** The config meta of the first rendered page, copied into the SPA shell so pages rendered later read the store too. */
export function withConfigInShell(files: Map<string, Buffer>, brandId: string): void {
  const configMeta = new RegExp(`<meta name="${brandId}-config" content="[^"]*"\\/?>`);
  const shell = files.get('__spa-fallback.html')?.toString('utf8');
  if (!shell || configMeta.test(shell)) return;
  const page = [...files].find(([name]) => name === 'index.html' || name.endsWith('/index.html'))?.[1].toString('utf8');
  const meta = page?.match(configMeta)?.[0];
  if (meta) files.set('__spa-fallback.html', Buffer.from(shell.replace('<head>', `<head>${meta}`)));
}
