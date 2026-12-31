import { getKitConfig } from '../config.js';
import { shop } from '../shop/catalog.js';

export type PrerenderOptions = { pages?: string[]; extra?: string[]; sample?: boolean };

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

/**
 * A product page prerendered when there's no real product to prerender: React Router builds a site without server
 * rendering only if each route with a loader has at least one prerendered page, so a store with no products yet still
 * gets one (it shows "not found" and is never linked).
 */
export const PLACEHOLDER_PRODUCT_PATH = '/products/example';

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
  for (const slug of options.pages ?? []) paths.add(`/pages/${slug}`);
  if (!connected) return [...new Set([...paths, PLACEHOLDER_PRODUCT_PATH])];
  const [products, collections] = await Promise.all([shop.productSlugs(), shop.collectionSlugs()]);
  const limit = options.sample ? 1 : Infinity;
  for (const slug of collections.slice(0, limit)) paths.add(`/collections/${slug}`);
  for (const slug of products.slice(0, limit)) paths.add(`/products/${slug}`);
  if (!products.length) paths.add(PLACEHOLDER_PRODUCT_PATH);
  return [...paths];
}
