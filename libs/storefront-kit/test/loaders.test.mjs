import assert from 'node:assert/strict';
import test from 'node:test';
import { clientLoaderFor, prerenderPaths } from '../dist/index.js';

test('a client loader uses prerendered data and falls back to loading in the browser', async () => {
  const load = async ({ params }) => ({ slug: params.slug, from: 'live' });
  const clientLoader = clientLoaderFor(load);
  assert.deepEqual(await clientLoader({ params: { slug: 'tee' }, serverLoader: async () => ({ slug: 'tee', from: 'prerender' }) }), { slug: 'tee', from: 'prerender' });
  assert.deepEqual(
    await clientLoader({
      params: { slug: 'new' },
      serverLoader: async () => {
        throw new Error('not prerendered');
      },
    }),
    { slug: 'new', from: 'live' },
  );
});

test('prerender paths list every product and collection from the Shop API', async () => {
  process.env.ENDOFSZN_CHANNEL_TOKEN = 'northside';
  process.env.ENDOFSZN_SHOP_API = 'https://shop.example.com/shop-api';
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, token: init.headers['vendure-token'] });
    if (body.query.includes('KitSearch')) {
      return Response.json({ data: { search: { totalItems: 2, items: [{ slug: 'tee', productName: 'Tee', productAsset: null }, { slug: 'hoodie', productName: 'Hoodie', productAsset: null }] } } });
    }
    return Response.json({ data: { collections: { totalItems: 1, items: [{ slug: 'new-arrivals' }] } } });
  };
  const paths = await prerenderPaths({ pages: ['shipping'] });
  assert.deepEqual(paths, ['/', '/cart', '/collections/all', '/pages/shipping', '/collections/new-arrivals', '/products/tee', '/products/hoodie']);
  assert.ok(calls.every(call => call.url === 'https://shop.example.com/shop-api' && call.token === 'northside'));
  const sample = await prerenderPaths({ sample: true });
  assert.deepEqual(sample, ['/', '/cart', '/collections/all', '/collections/new-arrivals', '/products/tee']);
  assert.deepEqual((await prerenderPaths({ extra: ['/about'], sample: true })).slice(0, 4), ['/', '/cart', '/collections/all', '/about']);
  process.env.ENDOFSZN_PRERENDER_PATHS = JSON.stringify(['/products/hoodie', '/products/gone', '/']);
  assert.deepEqual(await prerenderPaths({}), ['/', '/products/hoodie', '/cart', '/collections/all']);
  delete process.env.ENDOFSZN_PRERENDER_PATHS;
  delete process.env.ENDOFSZN_CHANNEL_TOKEN;
  assert.deepEqual(await prerenderPaths(), ['/', '/cart', '/collections/all', '/products/example']);
  assert.deepEqual(await prerenderPaths({ pages: ['shipping'] }), ['/', '/cart', '/collections/all', '/pages/shipping', '/products/example']);
});

test('a store with no products yet still prerenders one product page, so its first preview builds', async () => {
  process.env.ENDOFSZN_CHANNEL_TOKEN = 'new-store';
  process.env.ENDOFSZN_SHOP_API = 'https://shop.example.com/shop-api';
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (body.query.includes('KitSearch')) return Response.json({ data: { search: { totalItems: 0, items: [] } } });
    return Response.json({ data: { collections: { totalItems: 0, items: [] } } });
  };
  assert.deepEqual(await prerenderPaths(), ['/', '/cart', '/collections/all', '/products/example']);
  delete process.env.ENDOFSZN_CHANNEL_TOKEN;
});
