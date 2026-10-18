import { getKitConfig } from '../config.js';
import { shopRequest } from './client.js';
import type { Collection, Product, ProductSummary, StoreInfo } from './types.js';

const ASSET = 'id preview width height focalPoint { x y }';

const SUMMARY = `
  productId
  productName
  slug
  description
  productAsset { id preview focalPoint { x y } }
  price { __typename ... on PriceRange { min max } ... on SinglePrice { value } }
  currencyCode
  inStock
`;

type RawSummary = Omit<ProductSummary, 'name' | 'image'> & { productName: string; productAsset: ProductSummary['image'] };

function summary(raw: RawSummary): ProductSummary {
  const { productName, productAsset, ...rest } = raw;
  return { ...rest, name: productName, image: productAsset };
}

export type SearchOptions = { term?: string; collectionSlug?: string; take?: number; skip?: number };

async function search(options: SearchOptions = {}): Promise<{ totalItems: number; items: ProductSummary[] }> {
  const query = `query KitSearch($input: SearchInput!) { search(input: $input) { totalItems items { ${SUMMARY} } } }`;
  const input = { term: options.term || undefined, collectionSlug: options.collectionSlug, take: options.take ?? 24, skip: options.skip ?? 0, groupByProduct: true };
  const { search: result } = await shopRequest<{ search: { totalItems: number; items: RawSummary[] } }>(query, { input });
  return { totalItems: result.totalItems, items: result.items.map(summary) };
}

async function collectionProducts(slug: string, options: Omit<SearchOptions, 'collectionSlug'> = {}): Promise<ProductSummary[]> {
  return (await search({ ...options, collectionSlug: slug })).items;
}

async function collections(): Promise<Collection[]> {
  const query = `query KitCollections { collections(options: { topLevelOnly: true, sort: { position: ASC } }) { items { id name slug description featuredAsset { ${ASSET} } } } }`;
  return (await shopRequest<{ collections: { items: Collection[] } }>(query)).collections.items;
}

async function collection(slug: string): Promise<Collection | null> {
  const query = `query KitCollection($slug: String!) { collection(slug: $slug) { id name slug description featuredAsset { ${ASSET} } } }`;
  return (await shopRequest<{ collection: Collection | null }>(query, { slug })).collection;
}

async function product(slug: string): Promise<Product | null> {
  const query = `
    query KitProduct($slug: String!) {
      product(slug: $slug) {
        id name slug description
        featuredAsset { ${ASSET} }
        assets { ${ASSET} }
        optionGroups { id code name options { id code name } }
        variants { id name sku price priceWithTax currencyCode stockLevel options { id code name groupId } }
        collections { id name slug }
      }
    }
  `;
  return (await shopRequest<{ product: Product | null }>(query, { slug })).product;
}

async function store(): Promise<StoreInfo> {
  const config = getKitConfig();
  const { activeChannel } = await shopRequest<{ activeChannel: { code: string; defaultCurrencyCode: string } }>('query KitStore { activeChannel { code defaultCurrencyCode } }');
  return { code: activeChannel.code, name: config.storeName || activeChannel.code, currencyCode: activeChannel.defaultCurrencyCode };
}

async function productSlugs(): Promise<string[]> {
  const slugs: string[] = [];
  const take = 100;
  for (let skip = 0; ; skip += take) {
    const page = await search({ take, skip });
    slugs.push(...page.items.map(item => item.slug));
    if (skip + take >= page.totalItems || !page.items.length) break;
  }
  return slugs;
}

async function collectionSlugs(): Promise<string[]> {
  const query = 'query KitCollectionSlugs($options: CollectionListOptions) { collections(options: $options) { totalItems items { slug } } }';
  const slugs: string[] = [];
  const take = 100;
  for (let skip = 0; ; skip += take) {
    const { collections: page } = await shopRequest<{ collections: { totalItems: number; items: Array<{ slug: string }> } }>(query, { options: { take, skip } });
    slugs.push(...page.items.map(item => item.slug));
    if (skip + take >= page.totalItems || !page.items.length) break;
  }
  return slugs;
}

export const shop = { search, collectionProducts, collections, collection, product, store, productSlugs, collectionSlugs };
