import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brandKitFrom, brandKitFromRendered } from '../dist/index.js';

const html = `<!doctype html><html><head>
  <title>Harbor Goods &amp; Co</title>
  <meta property="og:site_name" content="Harbor Goods">
  <meta name="description" content="Waxed canvas bags, made in Maine.">
  <meta name="theme-color" content="#1F4D3A">
  <meta property="og:image" content="/images/share.jpg">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <link rel="stylesheet" href="/assets/site.css">
  <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@700&family=Inter&display=swap" rel="stylesheet">
  <style>:root { --brand-primary: #1f4d3a; } body { font-family: "Inter", system-ui; color: #111; background: #fff; }</style>
</head><body>
  <header><img class="site-logo" src="/logo.png" alt="Harbor Goods"></header>
  <img src="/images/hero.jpg" width="1600"><img src="/pixel.gif" width="1"><img src="/icon.svg">
  <a style="color: rgb(201, 120, 54)">Shop</a>
</body></html>`;

test('a brand kit is read from a page and its styles', () => {
    const kit = brandKitFrom(html, ['h1, h2 { font-family: "Playfair Display", Georgia, serif; } .button { background: #C97836; }'], 'https://harborgoods.com/');
    assert.equal(kit.name, 'Harbor Goods');
    assert.equal(kit.description, 'Waxed canvas bags, made in Maine.');
    assert.equal(kit.colors[0], '#1F4D3A');
    assert.ok(kit.colors.includes('#C97836'));
    assert.ok(kit.neutrals.includes('#111111') && kit.neutrals.includes('#FFFFFF'));
    assert.deepEqual(kit.fonts.slice(0, 2), ['Playfair Display', 'Inter']);
    assert.deepEqual(kit.suggestedFonts, { heading: 'Georgia', body: 'Inter' });
    assert.equal(kit.logo, 'https://harborgoods.com/logo.png');
    assert.deepEqual(kit.images, ['https://harborgoods.com/images/share.jpg', 'https://harborgoods.com/images/hero.jpg']);
    assert.deepEqual(kit.stylesheets, ['https://harborgoods.com/assets/site.css']);
});

test('an empty page gives an empty kit', () => {
    const kit = brandKitFrom('<html></html>', [], 'https://example.com/');
    assert.equal(kit.name, null);
    assert.deepEqual(kit.colors, []);
    assert.equal(kit.logo, null);
    assert.deepEqual(kit.suggestedFonts, { heading: 'Inter', body: 'Inter' });
});

test('a brand kit is read from what a rendered page shows', () => {
    const kit = brandKitFromRendered({
        url: 'https://fahmee.example/',
        name: 'Fahmee Bakery',
        description: 'Sourdough in Toronto',
        colors: [
            ['rgb(255, 255, 255)', 900],
            ['rgb(124, 45, 18)', 300],
            ['rgba(0, 0, 0, 0)', 5000],
            ['rgb(234, 179, 8)', 120],
            ['rgb(17, 17, 17)', 200],
            ['not a colour', 50],
        ],
        headingFonts: ['"Fraunces", Georgia, serif', '"Fraunces", serif', 'Inter, sans-serif'],
        bodyFonts: ['Inter, system-ui, sans-serif', 'Inter, sans-serif', '-apple-system, sans-serif'],
        logo: '/img/logo.png',
        images: ['/img/hero.jpg', '/img/logo.png', 'data:image/png;base64,xx', '/img/hero.jpg', '/img/loaf.jpg'],
    });
    assert.equal(kit.name, 'Fahmee Bakery');
    assert.deepEqual(kit.colors, ['#7C2D12', '#EAB308'], 'saturated colours, most seen first; transparent and invalid ones dropped');
    assert.deepEqual(kit.neutrals, ['#FFFFFF', '#111111']);
    assert.deepEqual(kit.fonts, ['Fraunces', 'Inter']);
    assert.deepEqual(kit.suggestedFonts, { heading: 'Georgia', body: 'Inter' });
    assert.equal(kit.logo, 'https://fahmee.example/img/logo.png');
    assert.deepEqual(kit.images, ['https://fahmee.example/img/hero.jpg', 'https://fahmee.example/img/loaf.jpg'], 'absolute, deduplicated, without the logo or data URLs');
});
