import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultContent, defineContent, fieldAt, image, link, list, longText, resolveContent, text, toggle } from '../dist/index.js';

const schema = defineContent({
  hero: { headline: text({ default: 'New season', max: 20 }), image: image({ alt: 'Hero' }), button: link({ label: 'Shop', to: '/collections/all' }) },
  announcement: { text: longText({ default: 'Free shipping' }), show: toggle({ default: false }) },
  faq: { items: list({ question: text(), answer: longText() }, { max: 2 }) },
});

test('defaults fill every field', () => {
  const values = defaultContent(schema);
  assert.equal(values.hero.headline, 'New season');
  assert.deepEqual(values.hero.image, { id: null, preview: null, alt: 'Hero' });
  assert.deepEqual(values.hero.button, { label: 'Shop', to: '/collections/all' });
  assert.equal(values.announcement.show, false);
  assert.deepEqual(values.faq.items, []);
});

test('stored values win, and values of the wrong type fall back with a problem', () => {
  const { values, problems } = resolveContent(schema, {
    hero: { headline: 'A headline that is far too long', image: { id: '7', preview: '/assets/hero.jpg', alt: 'Model in the hoodie' }, button: 'nope' },
    announcement: { show: 'yes' },
    faq: { items: [{ question: 'Sizes?', answer: 'True to size' }, { question: 'Returns?' }, { question: 'Extra' }] },
    unknown: { anything: true },
  });
  assert.equal(values.hero.headline, 'A headline that is far too long');
  assert.equal(values.hero.image.preview, '/assets/hero.jpg');
  assert.deepEqual(values.hero.button, { label: 'Shop', to: '/collections/all' });
  assert.equal(values.announcement.show, false);
  assert.equal(values.faq.items.length, 2);
  assert.equal(values.faq.items[1].answer, '');
  assert.deepEqual(
    problems.map(entry => entry.path).sort(),
    ['announcement.show', 'faq.items', 'hero.button', 'hero.headline'].sort(),
  );
});

test('fieldAt reads nested paths', () => {
  const { values } = resolveContent(schema, { faq: { items: [{ question: 'Q', answer: 'A' }] } });
  assert.equal(fieldAt(values, 'faq.items.0.question'), 'Q');
  assert.equal(fieldAt(values, 'hero.missing'), undefined);
});
