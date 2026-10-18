import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { ContentImage, ContentLink, ContentProvider, defineContent, image, link, plainText, RichText, Seo, text, Text } from '../dist/index.js';

const schema = defineContent({ hero: { headline: text({ default: 'New season' }), image: image({ alt: 'Hero' }), button: link({ label: 'Shop', to: '/collections/all' }) } });

function render(children, stored) {
  return renderToStaticMarkup(h(MemoryRouter, null, h(ContentProvider, { schema, stored }, children)));
}

test('content renders plainly on live sites', () => {
  delete globalThis.__ENDOFSZN__;
  const html = render([h(Text, { key: 1, field: 'hero.headline', as: 'h1', className: 'text-5xl' }), h(ContentLink, { key: 2, field: 'hero.button' }), h(ContentImage, { key: 3, field: 'hero.image' })], {
    hero: { headline: 'Made in small runs' },
  });
  assert.equal(html, '<h1 class="text-5xl">Made in small runs</h1><a href="/collections/all" data-discover="true">Shop</a>');
});

test('content is marked in previews, and a missing picture shows a placeholder to pick one', () => {
  globalThis.__ENDOFSZN__ = { preview: { token: 'p' } };
  const html = render([h(Text, { key: 1, field: 'hero.headline', as: 'h1' }), h(ContentImage, { key: 2, field: 'hero.image', className: 'h-64' })], {});
  delete globalThis.__ENDOFSZN__;
  assert.match(html, /<h1 data-content-field="hero.headline" data-content-kind="text">New season<\/h1>/);
  assert.match(html, /role="img" aria-label="No picture chosen yet"[^>]*data-content-field="hero.image" data-content-kind="image"/);
});

test('RichText keeps a safe subset of HTML and drops the rest', () => {
  const html = renderToStaticMarkup(
    h(RichText, {
      html: '<p>Heavyweight <b>cotton</b> &amp; <a href="javascript:alert(1)">bad</a> <a href="/pages/fit">fit</a><script>alert(1)</script></p><ul><li>One</li><li onclick="x()">Two</li></ul><img src=x onerror=alert(1)>',
    }),
  );
  assert.equal(html, '<div><p>Heavyweight <strong>cotton</strong> &amp; <span>bad</span> <a href="/pages/fit">fit</a>alert(1)</p><ul><li>One</li><li>Two</li></ul></div>');
  assert.equal(plainText('<p>Heavyweight&nbsp;<b>cotton</b> &amp; wool</p>'), 'Heavyweight cotton & wool');
});

test('Seo renders the title, description and robots', () => {
  const html = renderToStaticMarkup(h(Seo, { title: 'Northside', description: 'Streetwear', noindex: true }));
  assert.match(html, /<title>Northside<\/title>/);
  assert.match(html, /<meta name="description" content="Streetwear"\/>/);
  assert.match(html, /<meta name="robots" content="noindex"\/>/);
});

test('Seo adds the canonical URL on live sites, and none on pages kept out of search', () => {
  process.env.ENDOFSZN_SITE_URL = 'https://northside.endofszn.com';
  const page = path => renderToStaticMarkup(h(MemoryRouter, { initialEntries: [path] }, h(Seo, { title: 'Tee', noindex: path === '/cart' })));
  assert.match(page('/products/tee/'), /<link rel="canonical" href="https:\/\/northside\.endofszn\.com\/products\/tee"\/>/);
  assert.match(page('/'), /href="https:\/\/northside\.endofszn\.com\/"/);
  assert.doesNotMatch(page('/cart'), /canonical/);
  delete process.env.ENDOFSZN_SITE_URL;
  assert.doesNotMatch(page('/products/tee'), /canonical/);
});
