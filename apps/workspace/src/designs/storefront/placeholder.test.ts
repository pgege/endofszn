import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isPlaceholderProduct } from './page-checks';
import { seoReview } from './seo';

const page = (title: string) => Buffer.from(`<html><head><title>${title}</title><meta name="description" content="d"><link rel="canonical" href="x"></head></html>`);

describe('a store with no products yet', () => {
  it("knows the kit's placeholder product page", () => {
    assert.equal(isPlaceholderProduct('/products/example/'), true);
    assert.equal(isPlaceholderProduct('/base/products/example'), true);
    assert.equal(isPlaceholderProduct('/products/example-tee/'), false);
  });

  it('asks product JSON-LD of real product pages only', () => {
    const files = new Map([
      ['products/example/index.html', page('Not found')],
      ['products/tee/index.html', page('Tee')],
      ['__spa-fallback.html', page('Shell')],
    ]);
    assert.deepEqual(
      seoReview(files, { canonical: true }).problems.map(problem => problem.path),
      ['/products/tee'],
    );
  });
});
