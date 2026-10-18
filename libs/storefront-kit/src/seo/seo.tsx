import { useContext } from 'react';
import { UNSAFE_LocationContext } from 'react-router';
import { getKitConfig } from '../config.js';
import { assetUrl } from '../image/image.js';
import type { Asset, Product } from '../shop/types.js';

export type SeoProps = { title: string; description?: string; image?: Asset | null; canonical?: string; noindex?: boolean };

export function canonicalUrl(pathname: string): string | null {
  const site = getKitConfig().siteUrl?.replace(/\/+$/, '');
  if (!site) return null;
  return `${site}${pathname === '/' ? '/' : pathname.replace(/\/+$/, '')}`;
}

export function Seo({ title, description, image, canonical, noindex }: SeoProps) {
  const pathname = useContext(UNSAFE_LocationContext)?.location?.pathname;
  const href = canonical ?? (!noindex && pathname ? canonicalUrl(pathname) : null);
  const imageUrl = image ? assetUrl(image, 1200, 630) : null;
  return (
    <>
      <title>{title}</title>
      {description ? <meta name="description" content={description} /> : null}
      {href ? <link rel="canonical" href={href} /> : null}
      {noindex ? <meta name="robots" content="noindex" /> : null}
      <meta property="og:title" content={title} />
      {description ? <meta property="og:description" content={description} /> : null}
      {imageUrl ? <meta property="og:image" content={imageUrl} /> : null}
      <meta name="twitter:card" content={imageUrl ? 'summary_large_image' : 'summary'} />
    </>
  );
}

export function productJsonLd(product: Product, url?: string): Record<string, unknown> {
  const prices = product.variants.map(variant => variant.priceWithTax);
  const currency = product.variants[0]?.currencyCode ?? getKitConfig().currencyCode;
  const inStock = product.variants.some(variant => variant.stockLevel !== 'OUT_OF_STOCK');
  const ranged = new Set(prices).size > 1;
  const offer = {
    '@type': ranged ? 'AggregateOffer' : 'Offer',
    priceCurrency: currency,
    ...(ranged ? { lowPrice: Math.min(...prices) / 100, highPrice: Math.max(...prices) / 100 } : { price: (prices[0] ?? 0) / 100 }),
    availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
    ...(url ? { url } : {}),
  };
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: product.description.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    sku: product.variants[0]?.sku,
    image: [product.featuredAsset, ...product.assets].filter((asset): asset is Asset => !!asset).map(asset => assetUrl(asset, 1200)),
    offers: offer,
  };
}

export function ProductJsonLd({ product, url }: { product: Product; url?: string }) {
  const json = JSON.stringify(productJsonLd(product, url)).replace(/</g, '\\u003c');
  return <script type="application/ld+json">{json}</script>;
}
