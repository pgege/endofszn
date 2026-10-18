import assert from 'node:assert/strict';
import test from 'node:test';
import { assetSrcSet, assetUrl, formatMoney, priceLabel, productJsonLd } from '../dist/index.js';

test('money and price labels', () => {
  assert.equal(formatMoney(3800, 'USD', 'en-US'), '$38.00');
  assert.equal(priceLabel({ __typename: 'PriceRange', min: 3800, max: 4200 }, 'USD', 'en-US'), 'From $38.00');
  assert.equal(priceLabel({ __typename: 'PriceRange', min: 3800, max: 3800 }, 'USD', 'en-US'), '$38.00');
  assert.equal(priceLabel({ __typename: 'SinglePrice', value: 7200 }, 'USD', 'en-US'), '$72.00');
});

test('asset urls drop the origin and ask the asset server for sizes', () => {
  assert.equal(assetUrl('https://store.example.com/assets/preview/ab/tee.jpg', 640), '/assets/preview/ab/tee.jpg?format=webp&w=640');
  assert.equal(assetUrl({ preview: '/assets/tee.jpg' }, 600, 400), '/assets/tee.jpg?format=webp&w=600&h=400&mode=crop');
  assert.equal(assetSrcSet({ preview: '/assets/tee.jpg' }, [320, 640]), '/assets/tee.jpg?format=webp&w=320 320w, /assets/tee.jpg?format=webp&w=640 640w');
});

test('product structured data', () => {
  const json = productJsonLd(
    {
      id: '1',
      name: 'Washed Logo Tee',
      slug: 'washed-logo-tee',
      description: '<p>Heavyweight <b>cotton</b></p>',
      featuredAsset: { preview: '/assets/tee.jpg' },
      assets: [],
      optionGroups: [],
      collections: [],
      variants: [
        { id: '1', name: 'S', sku: 'TEE-S', price: 3800, priceWithTax: 3800, currencyCode: 'USD', stockLevel: 'IN_STOCK', options: [] },
        { id: '2', name: 'L', sku: 'TEE-L', price: 4200, priceWithTax: 4200, currencyCode: 'USD', stockLevel: 'OUT_OF_STOCK', options: [] },
      ],
    },
    'https://northside.example.com/products/washed-logo-tee',
  );
  assert.equal(json['@type'], 'Product');
  assert.equal(json.description, 'Heavyweight cotton');
  assert.deepEqual(json.offers, {
    '@type': 'AggregateOffer',
    priceCurrency: 'USD',
    lowPrice: 38,
    highPrice: 42,
    availability: 'https://schema.org/InStock',
    url: 'https://northside.example.com/products/washed-logo-tee',
  });
});
