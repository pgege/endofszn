import assert from 'node:assert/strict';
import http from 'node:http';
import { chromium } from 'playwright-core';

const base = process.env.STUDIO_URL ?? `http://localhost:${process.env.STUDIO_PORT ?? 3105}`;
const key = process.env.COMMERCE_INTERNAL_KEY;
const store = process.env.STUDIO_VERIFY_STORE ?? 'northside';
const owner = { kind: 'person', name: 'Verify Owner', personId: 'verify-1' };
const builder = { kind: 'builder', name: 'Builder', runId: `verify-preview-${Date.now()}`, actingFor: 'verify-1' };
const steps = [];

if (!key) throw new Error('COMMERCE_INTERNAL_KEY is required');

async function call(method, route, body) {
  const response = await fetch(`${base}/internal/studio${route}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-internal-key': key, 'x-studio-store': store },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`${method} ${route} → ${response.status} ${JSON.stringify(data)}`);
  return data;
}

async function step(name, work) {
  const started = performance.now();
  const detail = await work();
  steps.push({ name, ms: Math.round(performance.now() - started), ...(detail ? { detail } : {}) });
  console.log(`✓ ${name} (${steps.at(-1).ms} ms)${detail ? ` ${JSON.stringify(detail)}` : ''}`);
}

const design = await call('POST', '/designs', { store, name: 'Preview check', actor: owner, from: { kind: 'template', brand: { primary: '#1F4D3A' } } });
const terminal = command => call('POST', `/designs/${design.id}/command`, { actor: builder, command });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const pageErrors = [];
page.on('pageerror', error => pageErrors.push(error.message));
const heading = () => page.locator('main h1').first();

try {
  await step('the first preview of a new design compiles it and renders the home page', async () => {
    const link = await call('POST', `/designs/${design.id}/preview-link`, {});
    assert.match(link.url, /^http:\/\/preview\.localhost:4300\/d\//);
    await page.goto(link.url);
    await heading().waitFor({ timeout: 60_000 });
    await page.evaluate(() => (window.__studioMarker = 'kept'));
    return { url: link.url.replace(/\/d\/[^/]+\/[^/]+\//, '/d/<design>/<token>/'), heading: await heading().textContent() };
  });

  await step('the preview origin passes store photos through to the asset server', async () => {
    const response = await fetch(`${new URL(page.url()).origin}/media/preview/verify-missing.png`);
    assert.equal(response.status, 404);
    assert.doesNotMatch(await response.text(), /<html|<!doctype/i);
    const photos = await page.evaluate(() => [...document.querySelectorAll('img')].filter(image => image.src.includes('/media/')).map(image => new URL(image.src).origin));
    assert.ok(photos.every(origin => origin === new URL(page.url()).origin), JSON.stringify(photos));
    return { photosOnPage: photos.length };
  });

  await step('a block edit swaps modules in place and the command waits for the preview', async () => {
    const before = await heading().evaluate(element => getComputedStyle(element).fontSize);
    const result = await terminal("sed -i 's/text-4xl tracking-tight md:text-6xl/text-6xl tracking-tight md:text-8xl/' app/blocks/Hero.tsx");
    assert.deepEqual(result.changed, ['app/blocks/Hero.tsx']);
    assert.equal(result.preview?.tree, result.draft, JSON.stringify(result.preview));
    assert.deepEqual(result.preview.errors, []);
    await page.waitForFunction(() => document.querySelector('main h1')?.className.includes('md:text-8xl'));
    const after = await heading().evaluate(element => getComputedStyle(element).fontSize);
    assert.notEqual(after, before);
    assert.equal(await page.evaluate(() => window.__studioMarker), 'kept');
    assert.match((await heading().getAttribute('data-studio-source')) ?? '', /^app\/blocks\/Hero\.tsx:\d+:\d+$/);
    return { fontSize: `${before} → ${after}`, ackMs: result.preview.ms };
  });

  await step('a syntax error keeps the last good render and comes back as a compile error', async () => {
    const result = await terminal("sed -i 's/export function Hero() {/export function Hero() {{/' app/blocks/Hero.tsx");
    assert.equal(result.compileErrors[0]?.file, 'app/blocks/Hero.tsx');
    assert.equal(result.preview?.status, 'compile-errors');
    await page.getByRole('status').filter({ hasText: 'Working' }).waitFor();
    assert.ok(await heading().isVisible());
    const fixed = await terminal("sed -i 's/export function Hero() {{/export function Hero() {/' app/blocks/Hero.tsx");
    assert.deepEqual(fixed.compileErrors, []);
    assert.equal(fixed.preview?.tree, fixed.draft);
    assert.equal(await page.evaluate(() => window.__studioMarker), 'kept');
  });

  await step('a render error rolls back to the last good render and is reported', async () => {
    const result = await terminal("sed -i 's/export function Hero() {/export function Hero() {\\n  if (typeof window !== \"undefined\") throw new Error(\"Hero exploded\");/' app/blocks/Hero.tsx");
    assert.ok(result.preview?.errors.some(error => error.includes('Hero exploded')), JSON.stringify(result.preview));
    assert.ok(await heading().isVisible());
    const fixed = await terminal("sed -i '/Hero exploded/d' app/blocks/Hero.tsx");
    assert.deepEqual(fixed.preview?.errors, []);
  });

  await step('a routes change reloads the preview from the manifest and the new page works', async () => {
    const result = await terminal(
      "printf 'export default function Hello() {\\n  return <main className=\"site py-24\"><h1>Hello from a new page</h1></main>;\\n}\\n' > app/routes/hello.tsx && sed -i \"s#route('cart', 'routes/cart.tsx'),#route('cart', 'routes/cart.tsx'),\\n  route('hello', 'routes/hello.tsx'),#\" app/routes.ts",
    );
    assert.deepEqual(result.changed.sort(), ['app/routes.ts', 'app/routes/hello.tsx']);
    assert.equal(result.preview?.tree, result.draft);
    await page.evaluate(() => {
      const anchor = document.createElement('a');
      anchor.href = '/hello';
      anchor.textContent = 'hello';
      document.body.append(anchor);
      anchor.click();
    });
    await page.locator('h1', { hasText: 'Hello from a new page' }).waitFor();
    assert.match(new URL(page.url()).pathname, /^\/d\/[^/]+\/[^/]+\/hello$/);
  });

  await step('content pushed to the channel shows straight away', async () => {
    await page.goBack();
    await heading().waitFor();
    await call('POST', `/designs/${design.id}/preview-content`, { values: { hero: { headline: 'A headline typed in the studio' } } });
    await page.locator('main h1', { hasText: 'A headline typed in the studio' }).waitFor();
  });

  await step('a pinned version shows that version and ignores later edits', async () => {
    await call('POST', `/designs/${design.id}/run-ended`, { actor: builder, outcome: 'finished', summary: 'Preview check edits' });
    const pinned = await call('POST', `/designs/${design.id}/preview-link`, { version: 1 });
    const second = await browser.newPage();
    await second.goto(pinned.url);
    await second.locator('main h1').first().waitFor({ timeout: 60_000 });
    const pinnedClass = await second.locator('main h1').first().getAttribute('class');
    assert.ok(pinnedClass.includes('md:text-6xl') && !pinnedClass.includes('md:text-8xl'), pinnedClass);
    await second.close();
  });

  await step('edit mode in the studio page edits text in place and hands pictures and code to the page', async () => {
    const link = await call('POST', `/designs/${design.id}/preview-link`, {});
    const html = `<!doctype html><body style="margin:0"><iframe id="preview" src="${link.url}" style="width:1280px;height:900px;border:0"></iframe><script>
      window.messages = [];
      addEventListener('message', event => { if (event.origin === 'http://preview.localhost:4300') window.messages.push(event.data); });
      window.send = message => document.getElementById('preview').contentWindow.postMessage({ source: 'endofszn-studio', ...message }, 'http://preview.localhost:4300');
    </script></body>`;
    const server = http.createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(html));
    await new Promise(resolve => server.listen(5173, '127.0.0.1', resolve));
    const host = await browser.newPage();
    host.on('close', () => server.close());
    await host.goto('http://localhost:5173/studio');
    await host.waitForFunction(() => window.messages.some(message => message.type === 'ready'), null, { timeout: 30_000 });
    const frame = host.frameLocator('#preview');
    await host.evaluate(() => window.send({ type: 'edit-mode', on: true }));
    const headline = frame.locator('[data-content-field="hero.headline"]');
    await headline.click();
    await host.keyboard.press('ControlOrMeta+A');
    await host.keyboard.type('Fresh drops every Friday');
    await host.keyboard.press('Enter');
    await host.waitForFunction(() => window.messages.some(message => message.type === 'content-edit' && message.done));
    const edit = await host.evaluate(() => window.messages.find(message => message.type === 'content-edit' && message.done));
    assert.equal(edit.field, 'hero.headline');
    assert.equal(edit.value, 'Fresh drops every Friday');
    const button = frame.locator('[data-content-field="hero.button"]');
    await button.click();
    const pick = await host.waitForFunction(() => window.messages.find(message => message.type === 'content-pick')).then(handle => handle.jsonValue());
    assert.equal(pick.kind, 'link');
    assert.match(new URL(await frame.locator('body').evaluate(() => location.href)).pathname, /^\/d\/[^/]+\/[^/]+\/$/);
    await host.evaluate(() => window.send({ type: 'edit-mode', on: false }));
    await host.evaluate(() => window.send({ type: 'select-mode', on: true }));
    await frame.locator('main section').first().click({ position: { x: 5, y: 5 } });
    const selected = await host.waitForFunction(() => window.messages.find(message => message.type === 'select')).then(handle => handle.jsonValue());
    assert.match(selected.at, /^app\/blocks\/Hero\.tsx:\d+:\d+$/);
    await host.close();
    return { edited: edit.value, selected: selected.at };
  });

  assert.deepEqual(pageErrors.filter(message => !/Hero exploded/.test(message)), []);
} finally {
  await browser.close();
  await call('PATCH', `/designs/${design.id}`, { status: 'archived' }).catch(() => undefined);
}

console.log(JSON.stringify({ ok: true, design: design.id, steps }, null, 2));
