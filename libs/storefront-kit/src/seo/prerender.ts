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

export async function prerenderPaths(options: PrerenderOptions = {}): Promise<string[]> {
  const paths = new Set<string>(['/', '/cart', ...(options.extra ?? [])]);
  const connected = !!getKitConfig().channelToken && /^https?:/.test(getKitConfig().shopApi);
  const pages = [...(options.pages ?? [])];
  if (options.content) pages.push(...contentPageSlugs(resolveContent(options.content, connected ? await loadPublishedContent() : null).values));
  for (const slug of pages) paths.add(`/pages/${slug}`);
  if (!connected) return [...paths, '/collections/all', '/products/example'];
  const [products, collections] = await Promise.all([shop.productSlugs(), shop.collectionSlugs()]);
  const limit = options.sample ? 1 : Infinity;
  for (const slug of collections.slice(0, limit)) paths.add(`/collections/${slug}`);
  for (const slug of products.slice(0, limit)) paths.add(`/products/${slug}`);
  return [...paths];
}
