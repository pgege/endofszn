import { getKitConfig } from '../config.js';
import type { ContentSchema } from '../content/define.js';
import { resolveContent } from '../content/resolve.js';
import { loadPublishedContent } from '../loaders.js';
import { shop } from '../shop/catalog.js';

export type PrerenderOptions = { content?: ContentSchema; pages?: string[]; extra?: string[]; sample?: boolean };

function contentPageSlugs(values: unknown): string[] {
  const items = (values as { pages?: { items?: Array<{ slug?: unknown }> } }).pages?.items;
  return Array.isArray(items) ? items.map(item => item.slug).filter((slug): slug is string => typeof slug === 'string' && slug.length > 0) : [];
}

function onlyPaths(): string[] | null {
  const raw = typeof process !== 'undefined' ? process.env.ENDOFSZN_PRERENDER_PATHS : undefined;
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((path): path is string => typeof path === 'string') : null;
  } catch {
    return null;
  }
}

const groupOf = (path: string) => (path === '/' ? '/' : `/${path.split('/')[1]}`);

export async function prerenderPaths(options: PrerenderOptions = {}): Promise<string[]> {
  const only = onlyPaths();
  const all = await allPaths(options);
  if (!only) return all;
  const kept = all.filter(path => only.includes(path));
  const covered = new Set(kept.map(groupOf));
  for (const path of all) {
    if (covered.has(groupOf(path))) continue;
    kept.push(path);
    covered.add(groupOf(path));
  }
  return kept;
}

async function allPaths(options: PrerenderOptions): Promise<string[]> {
  const paths = new Set<string>(['/', '/cart', '/collections/all', ...(options.extra ?? [])]);
  const connected = !!getKitConfig().channelToken && /^https?:/.test(getKitConfig().shopApi);
  const pages = [...(options.pages ?? [])];
  if (options.content) pages.push(...contentPageSlugs(resolveContent(options.content, connected ? await loadPublishedContent() : null).values));
  for (const slug of pages) paths.add(`/pages/${slug}`);
  if (!connected) return [...new Set([...paths, '/products/example'])];
  const [products, collections] = await Promise.all([shop.productSlugs(), shop.collectionSlugs()]);
  const limit = options.sample ? 1 : Infinity;
  for (const slug of collections.slice(0, limit)) paths.add(`/collections/${slug}`);
  for (const slug of products.slice(0, limit)) paths.add(`/products/${slug}`);
  return [...paths];
}
