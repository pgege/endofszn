import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { NextFunction, Request, Response } from 'express';
import type { SandboxProvider } from '@pgege/kaboo-workspace/server';
import { buildProblem, withBase } from './build';
import { addressOf, deploymentFile, liveKey, liveValue, loadRouter, LocalRoutingStore, routerSource, storeKey, type EdgeRequest } from './edge';
import { parsePreviewPath, PREVIEW_PATH } from './handler';
import { contentKey, Storefronts, type StorefrontOptions } from './index';
import { storefrontOptionsFromEnv } from './options';
import { checkedRoutes, linkTargets } from './page-checks';
import { securityScan } from './security-scan';
import { kitAddsCanonical, robotsTxt, seoReview, sitemapXml, withConfigInShell } from './seo';
import { LocalFileStore, type FileStore } from './storage';
import { packTar, unpackTar } from './tar';

/** edge.yaml, from the repository (STOREFRONT_EDGE_TEMPLATE when the tests run from elsewhere). */
const edgeTemplate = storefrontOptionsFromEnv({ STOREFRONT_LOCAL_EDGE_PORT: "4400", STOREFRONT_EDGE_TEMPLATE: process.env.STOREFRONT_EDGE_TEMPLATE }).localEdge!.edgeTemplate;
const files = (entries: Record<string, string>) => new Map(Object.entries(entries).map(([name, text]) => [name, Buffer.from(text)]));

describe('tar', () => {
  it('round-trips files, long names included', () => {
    const long = `app/${'deep/'.repeat(30)}file.tsx`;
    const unpacked = unpackTar(packTar(files({ 'a.txt': 'one', [long]: 'two', 'empty.txt': '' })));
    assert.deepEqual([...unpacked.keys()].sort(), ['a.txt', 'empty.txt', long].sort());
    assert.equal(unpacked.get(long)!.toString(), 'two');
  });

  it("reads the system tar's archives and leaves out paths that escape", () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'storefront-tar-'));
    mkdirSync(path.join(dir, 'assets'));
    writeFileSync(path.join(dir, 'index.html'), '<html>');
    writeFileSync(path.join(dir, 'assets', `${'x'.repeat(120)}.js`), 'js');
    const archive = execFileSync('tar', ['-czf', '-', '-C', dir, '.'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
    const unpacked = unpackTar(archive);
    assert.equal(unpacked.get('index.html')!.toString(), '<html>');
    assert.equal(unpacked.get(`assets/${'x'.repeat(120)}.js`)!.toString(), 'js');
    assert.equal(unpackTar(packTar(files({ '../evil': 'x', '/abs': 'y' }))).size, 0);
  });
});

describe('security scan', () => {
  it('finds unsafe code in app/ only', () => {
    const found = securityScan(
      files({
        'app/routes/home.tsx': 'const a = 1;\n<div dangerouslySetInnerHTML={{ __html: x }} />\ndocument.cookie = "a=b";',
        'app/lib/run.ts': 'eval("1+1"); setTimeout("x()", 1); const s = document.createElement("script");',
        'scripts/build.mjs': 'eval("ignored")',
        'app/styles.css': 'document.cookie',
      }),
    );
    assert.deepEqual(
      found.map(finding => `${finding.file}:${finding.line} ${finding.rule}`).sort(),
      ['app/lib/run.ts:1 eval', 'app/lib/run.ts:1 script-injection', 'app/routes/home.tsx:2 raw-html', 'app/routes/home.tsx:3 cookies'].sort(),
    );
    assert.deepEqual(securityScan(files({ 'app/root.tsx': 'export default function Root() { return null; }' })), []);
  });
});

describe('SEO', () => {
  const page = (title: string, extra = '') => `<html><head><title>${title}</title><meta name="description" content="d"/><link rel="canonical" href="https://s/x"/>${extra}</head></html>`;

  it('reviews rendered pages', () => {
    const review = seoReview(
      files({
        'index.html': page('Home'),
        'products/tee/index.html': page('Tee'),
        'cart/index.html': '<title>Cart</title>',
        'about/index.html': '<html><title></title><meta name="robots" content="noindex"></html>',
        'assets/app.js': '',
      }),
      { canonical: true },
    );
    assert.deepEqual(review.pages, ['/', '/about', '/cart', '/products/tee']);
    assert.deepEqual(review.indexable, ['/', '/products/tee']);
    assert.deepEqual(review.problems.map(finding => `${finding.path} ${finding.problem}`).sort(), [
      "/ has no app shell for pages that aren't rendered yet",
      '/about has no title',
      '/products/tee has no product JSON-LD',
    ]);
    assert.ok(review.warnings.some(finding => finding.path === '/cart' && finding.problem === 'has no description'));
  });

  it('treats a missing canonical as a warning before kit 1.1.0', () => {
    const shell = { '__spa-fallback.html': '<html><head></head></html>' };
    const without = files({ ...shell, 'index.html': '<title>A</title><meta name="description" content="d">' });
    assert.equal(seoReview(without, { canonical: false }).problems.length, 0);
    assert.equal(seoReview(without, { canonical: true }).problems[0].problem, 'has no canonical URL');
    assert.equal(kitAddsCanonical(Buffer.from('{"dependencies":{"@endofszn/storefront-kit":"^2.1.0"}}'), '@endofszn/storefront-kit'), true);
    assert.equal(kitAddsCanonical(Buffer.from('{"dependencies":{"@endofszn/storefront-kit":"1.0.9"}}'), '@endofszn/storefront-kit'), false);
  });

  it('writes the sitemap, robots.txt and the shell config', () => {
    assert.equal(
      sitemapXml('https://acme.example.com', ['/', '/products/a&b']),
      '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>https://acme.example.com/</loc></url>\n  <url><loc>https://acme.example.com/products/a&amp;b</loc></url>\n</urlset>\n',
    );
    assert.match(robotsTxt('https://acme.example.com'), /Disallow: \/cart\n\nSitemap: https:\/\/acme\.example\.com\/sitemap\.xml/);
    const built = files({ '__spa-fallback.html': '<html><head></head></html>', 'index.html': '<head><meta name="endofszn-config" content="{&quot;store&quot;:&quot;a&quot;}"/></head>' });
    withConfigInShell(built, 'endofszn');
    assert.equal(built.get('__spa-fallback.html')!.toString(), '<html><head><meta name="endofszn-config" content="{&quot;store&quot;:&quot;a&quot;}"/></head></html>');
  });
});

describe('the edge', () => {
  const router = (values: Record<string, string>) => loadRouter({ get: async key => values[key] ?? null }, routerSource(readFileSync(edgeTemplate, 'utf8')));
  const request = (host: string, uri: string): { request: EdgeRequest } => ({ request: { uri, headers: { host: { value: host } } } });
  const live = { [liveKey('acme')]: liveValue('acme-store', '3fe7d6e5-f536-49b2-a4b7-c53d91569e8e') };

  it('routes a live address to its deployment with the router CloudFront runs', async () => {
    assert.equal(liveKey(addressOf('https://acme.endofszn.com')), 'live:acme');
    assert.equal(((await router(live)(request('acme.endofszn.com', '/products/tee'))) as EdgeRequest).uri, '/d/acme-store/3fe7d6e5-f536-49b2-a4b7-c53d91569e8e/products/tee/index.html');
    assert.equal(((await router(live)(request('acme.endofszn.com', '/assets/a.js'))) as EdgeRequest).uri, '/d/acme-store/3fe7d6e5-f536-49b2-a4b7-c53d91569e8e/assets/a.js');
    assert.equal(((await router(live)(request('other.endofszn.com', '/x'))) as EdgeRequest).uri, '/index.html');
    assert.deepEqual(await router(live)(request('acme.endofszn.com', '/d/acme-store/x')), { statusCode: 404, statusDescription: 'Not Found' });
  });

  it('serves deployment files with the SPA shell for pages not rendered', async () => {
    const storage: FileStore = new LocalFileStore(mkdtempSync(path.join(tmpdir(), 'storefront-deploy-')));
    const prefix = 'd/acme-store/3fe7d6e5-f536-49b2-a4b7-c53d91569e8e';
    await storage.put(`${prefix}/index.html`, 'home', 'text/html');
    await storage.put(`${prefix}/__spa-fallback.html`, 'shell', 'text/html');
    assert.equal((await deploymentFile(storage, `/${prefix}/`))!.body.toString(), 'home');
    assert.equal((await deploymentFile(storage, `/${prefix}/products/new/index.html`))!.body.toString(), 'shell');
    assert.equal(await deploymentFile(storage, `/${prefix}/assets/missing.js`), null);
    assert.equal(await deploymentFile(storage, `/${prefix}/../secret`), null);
  });

  it('moves a store to its new address and keeps the routing file format', async () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'storefront-routing-')), 'routing.json');
    const options: StorefrontOptions = { ...storefrontOptionsFromEnv({}), routing: { kind: 'file', file } };
    const storefronts = new Storefronts(options, { provider: {} as SandboxProvider, siteSettings: async () => ({ code: '', token: '', name: '', currencyCode: '', url: '' }) });
    const route = (storefronts as unknown as { route(store: string, address: string, id: string): Promise<void> }).route.bind(storefronts);
    const routing = new LocalRoutingStore(file);
    await routing.put('live:taken', 'another-store/11111111-1111-1111-1111-111111111111');
    await route('acme-store', 'acme', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
    await route('acme-store', 'acme-new', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb');
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
      'live:taken': 'another-store/11111111-1111-1111-1111-111111111111',
      'live:acme-new': 'acme-store/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      [storeKey('acme-store')]: 'live:acme-new',
    });
  });
});

describe('previews', () => {
  const commit = 'a'.repeat(40);

  const call = (handler: (req: Request, res: Response, next: NextFunction) => void, url: string, headers: Record<string, string> = {}) =>
    new Promise<{ status: number; body: string; headers: Record<string, string>; next: boolean }>(resolve => {
      const out = { status: 200, headers: {} as Record<string, string> };
      const res = {
        headersSent: false,
        status(code: number) {
          out.status = code;
          return res;
        },
        type(value: string) {
          out.headers['content-type'] = value;
          return res;
        },
        setHeader(name: string, value: string) {
          out.headers[name] = value;
          return res;
        },
        end(body?: Buffer | string) {
          resolve({ ...out, body: body ? body.toString() : '', next: false });
        },
      };
      handler({ originalUrl: url, url, method: 'GET', headers } as unknown as Request, res as unknown as Response, () => resolve({ ...out, body: '', next: true }));
    });

  it('serves a signed preview path and refuses a wrong key', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'storefront-previews-'));
    const options: StorefrontOptions = { ...storefrontOptionsFromEnv({ COMMERCE_INTERNAL_KEY: 'k' }), deployStorage: { kind: 'local', dir }, localEdge: undefined };
    const storefronts = new Storefronts(options, { provider: {} as SandboxProvider, siteSettings: async () => ({ code: '', token: '', name: '', currencyCode: '', url: '' }) });
    const storage: FileStore = new LocalFileStore(dir);
    await storage.put(`p/acme-store/${commit}/index.html`, 'home', 'text/html');
    await storage.put(`p/acme-store/${commit}/products/tee/index.html`, 'tee', 'text/html');
    await storage.put(`p/acme-store/${commit}/__spa-fallback.html`, 'shell', 'text/html');
    await storage.put(`p/acme-store/${commit}/assets/app.js`, 'js', 'text/javascript');
    const url = new URL(storefronts.previewUrl('acme-store', commit));
    assert.equal(url.origin, 'http://localhost:3106');
    const handler = storefronts.handler();
    assert.equal((await call(handler, url.pathname)).body, 'home');
    assert.equal((await call(handler, `${url.pathname}products/tee`)).body, 'tee');
    assert.equal((await call(handler, `${url.pathname}collections/new`)).body, 'shell');
    const asset = await call(handler, `${url.pathname}assets/app.js`);
    assert.equal(asset.headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.equal(asset.headers['x-robots-tag'], 'noindex');
    assert.equal((await call(handler, `${url.pathname}assets/missing.js`)).status, 404);
    assert.equal((await call(handler, `${PREVIEW_PATH}/acme-store/${commit}/${'x'.repeat(32)}/`)).status, 404);
    assert.equal((await call(handler, '/api/agent/workspace/health')).next, true);
  });

  it('parses preview paths and wraps configs for a base', () => {
    assert.deepEqual(parsePreviewPath(`${PREVIEW_PATH}/acme/${commit}/${'k'.repeat(32)}/products/a`), { store: 'acme', commit, key: 'k'.repeat(32), file: 'products/a' });
    assert.equal(parsePreviewPath(`${PREVIEW_PATH}/acme/${commit}/${'k'.repeat(32)}/../x`), null);
    const wrapped = withBase(files({ 'react-router.config.ts': 'rr', 'vite.config.ts': 'vite', 'app/root.tsx': 'root' }));
    assert.equal(wrapped.get('react-router.config.original.ts')!.toString(), 'rr');
    assert.match(wrapped.get('react-router.config.ts')!.toString(), /basename: process\.env\.STUDIO_BASE/);
    assert.match(wrapped.get('vite.config.ts')!.toString(), /from '\.\/vite\.config\.original'/);
  });
});

describe('page checks', () => {
  it('picks the shallowest routes and the site’s own links', () => {
    assert.deepEqual(checkedRoutes(['products/b/index.html', 'index.html', 'about/index.html', 'assets/x.js']), ['/', '/about/', '/products/b/']);
    assert.deepEqual(checkedRoutes([]), ['/']);
    const site = new URL('http://localhost:3106/api/agent/workspace/previews/s/c/k/');
    assert.deepEqual(linkTargets(site, new URL('http://localhost:3106/api/agent/workspace/previews/s/c/k/'), ['/api/agent/workspace/previews/s/c/k/products/a', '/about#team', 'https://elsewhere.com', '//cdn.x/y', '/api/agent/workspace/previews/s/c/k/']), [
      'http://localhost:3106/api/agent/workspace/previews/s/c/k/products/a',
      'http://localhost:3106/api/agent/workspace/previews/s/c/k/about',
    ]);
  });
});

describe('previews', () => {
  it('key identical files alike, whatever their order, and different files apart', () => {
    const a = new Map([['app/root.tsx', Buffer.from('root')], ['package.json', Buffer.from('{}')]]);
    const b = new Map([['package.json', Buffer.from('{}')], ['app/root.tsx', Buffer.from('root')]]);
    assert.equal(contentKey(a), contentKey(b));
    assert.match(contentKey(a), /^[0-9a-f]{64}$/);
    assert.notEqual(contentKey(a), contentKey(new Map([...a, ['app/root.tsx', Buffer.from('changed')]])));
    assert.notEqual(contentKey(a), contentKey(new Map([['app/other.tsx', Buffer.from('root')], ['package.json', Buffer.from('{}')]])));
  });

  it('key a preview by its files and the settings its build gets, so a changed setting builds again', async () => {
    let site = { code: 'tester', token: 't', name: 'Tester', currencyCode: 'CAD', url: 'https://tester.example.com' };
    const storefronts = new Storefronts(storefrontOptionsFromEnv({}), { provider: {} as SandboxProvider, siteSettings: async () => site });
    const files = contentKey(new Map([['package.json', Buffer.from('{}')]]));
    const first = await storefronts.previewRef('tester', files);
    assert.match(first, /^[0-9a-f]{64}$/);
    assert.equal(await storefronts.previewRef('tester', files), first);
    assert.notEqual(await storefronts.previewRef('tester', contentKey(new Map([['package.json', Buffer.from('{ }')]]))), first);
    site = { ...site, name: 'Tester Bakery' };
    assert.notEqual(await storefronts.previewRef('tester', files), first);
  });

  it('show why a build failed: the error lines, not the stack or npm notices', () => {
    const output = [
      'vite v8 building for production...',
      '\u001b[31m✗\u001b[39m Build failed in 34ms',
      'ShopApiError: No Channel with the token "x" could be found',
      '    at aggregateBindingErrorsIntoJsError (file:///workspace/design/node_modules/rolldown/dist/x.mjs:49:18)',
      'npm notice New major version of npm available!',
    ].join('\n');
    assert.equal(buildProblem(output), '✗ Build failed in 34ms\nShopApiError: No Channel with the token "x" could be found');
    const syntax = ['✓ 10675 modules transformed.', '✗ Build failed in 2.79s', 'Build failed with 1 error:', '\u001b[31m[builtin:vite-transform] \u001b[0mExpected `:` but found `<`', '   ╭─[ app/routes/home.tsx:1:40 ]', '  errors: [Getter/Setter]', '}'].join('\n');
    assert.equal(buildProblem(syntax), '✗ Build failed in 2.79s\nBuild failed with 1 error:\n[builtin:vite-transform] Expected `:` but found `<`\n   ╭─[ app/routes/home.tsx:1:40 ]');
    assert.equal(buildProblem('plain output\nwithout problems'), 'plain output\nwithout problems');
    assert.equal(buildProblem('Error: '.concat('x'.repeat(2000))).length, 1501);
  });
});
