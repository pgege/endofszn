import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { Picture, plainText, RichText, Seo } from '../dist/index.js';

test('Picture draws a store photo from its path on the same origin, and a placeholder until one is chosen', () => {
  const photo = renderToStaticMarkup(h(Picture, { src: 'http://localhost:3101/media/preview/ab/tote__preview.jpg', alt: 'Tote', aspect: 1, widths: [320] }));
  assert.match(photo, /src="\/media\/preview\/ab\/tote__preview\.jpg\?format=webp&amp;w=320&amp;h=320&amp;mode=crop"/);
  const empty = renderToStaticMarkup(h(Picture, { src: '', alt: '', aspect: 2, className: 'h-64' }));
  assert.equal(empty, '<div role="img" aria-label="No picture chosen yet" class="h-64" style="aspect-ratio:2"></div>');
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
