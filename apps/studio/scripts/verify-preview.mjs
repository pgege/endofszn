import assert from 'node:assert/strict';
import http from 'node:http';
import { chromium } from 'playwright-core';
import { studioGraph } from './studio-graph.mjs';

const base = process.env.STUDIO_URL ?? `http://localhost:${process.env.STUDIO_PORT ?? 3105}`;
const key = process.env.COMMERCE_INTERNAL_KEY;
const store = process.env.STUDIO_VERIFY_STORE ?? 'northside';
const owner = { kind: 'person', name: 'Verify Owner', personId: 'verify-1' };
const assistant = { kind: 'assistant', name: 'Assistant', runId: `verify-preview-${Date.now()}`, actingFor: 'verify-1' };
const steps = [];

if (!key) throw new Error('COMMERCE_INTERNAL_KEY is required');

const graph = studioGraph({ base, key });
const as = actor => (query, variables) => graph(query, variables, { store, actor });
const previewLink = async version => (await as(owner)('query($design: String!, $version: Int) { studioDesignPreview(design: $design, version: $version) { url } }', { design: design.id, version })).studioDesignPreview;

async function step(name, work) {
  const started = performance.now();
  const detail = await work();
  steps.push({ name, ms: Math.round(performance.now() - started), ...(detail ? { detail } : {}) });
  console.log(`✓ ${name} (${steps.at(-1).ms} ms)${detail ? ` ${JSON.stringify(detail)}` : ''}`);
}

const design = (await as(owner)('mutation { createStudioDesign(name: "Preview check", brand: { primary: "#1F4D3A" }) { id } }')).createStudioDesign;
const terminal = async command => {
  const result = (
    await as(assistant)('mutation($design: String!, $command: String!) { runStudioCommand(design: $design, command: $command) { changed draft preview { status tree ms errors } diagnostics { kind file } } }', { design: design.id, command })
  ).runStudioCommand;
  return { ...result, compileErrors: result.diagnostics.filter(item => item.kind === 'compile') };
};
const healthUntil = async (done, timeoutMs = 30_000) => {
  for (const started = Date.now(); Date.now() - started < timeoutMs; await new Promise(resolve => setTimeout(resolve, 1000))) {
    const health = (await as(owner)('query($design: String!) { studioDesignHealth(design: $design) { errors loading } }', { design: design.id })).studioDesignHealth;
    if (done(health)) return true;
  }
  return false;
};
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const pageErrors = [];
page.on('pageerror', error => pageErrors.push(error.message));
const heading = () => page.locator('main h1').first();

try {
  await step('the first preview of a new design compiles it and renders the home page', async () => {
    const link = await previewLink(null);
    assert.match(link.url, /^http:\/\/preview\.localhost:4310\/d\//);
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
    await terminal("sed -i 's/export function Hero() {/export function Hero() {\\n  if (typeof window !== \"undefined\") throw new Error(\"Hero exploded\");/' app/blocks/Hero.tsx");
    // kaboo-studio 0.2.6+: a change no longer waits for the preview to render; health draws the page and reports what it threw.
    const exploded = await healthUntil(health => health.errors.some(error => error.includes('Hero exploded')));
    assert.ok(exploded, 'health never reported the render error');
    assert.ok(await heading().isVisible());
    await terminal("sed -i '/Hero exploded/d' app/blocks/Hero.tsx");
    assert.ok(await healthUntil(health => health.errors.length === 0), 'health still reports errors after the fix');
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

  await step('a pinned version shows that version and ignores later edits', async () => {
    await as(assistant)('mutation { endStudioRun(summary: "Preview check edits", outcome: "finished") { version { number } } }');
    const pinned = await previewLink(1);
    const second = await browser.newPage();
    await second.goto(pinned.url);
    await second.locator('main h1').first().waitFor({ timeout: 60_000 });
    const pinnedClass = await second.locator('main h1').first().getAttribute('class');
    assert.ok(pinnedClass.includes('md:text-6xl') && !pinnedClass.includes('md:text-8xl'), pinnedClass);
    await second.close();
  });

  await step('select mode in the studio page hands the clicked element and its source to the page', async () => {
    const link = await previewLink(null);
    const html = `<!doctype html><body style="margin:0"><iframe id="preview" src="${link.url}" style="width:1280px;height:900px;border:0"></iframe><script>
      window.messages = [];
      addEventListener('message', event => { if (event.origin === 'http://preview.localhost:4310') window.messages.push(event.data); });
      window.send = message => document.getElementById('preview').contentWindow.postMessage({ source: 'endofszn-studio', ...message }, 'http://preview.localhost:4310');
    </script></body>`;
    const server = http.createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(html));
    await new Promise(resolve => server.listen(4211, '127.0.0.1', resolve));
    const host = await browser.newPage();
    host.on('close', () => server.close());
    await host.goto('http://localhost:4211/studio');
    await host.waitForFunction(() => window.messages.some(message => message.type === 'ready'), null, { timeout: 30_000 });
    const frame = host.frameLocator('#preview');
    await host.evaluate(() => window.send({ type: 'select-mode', on: true }));
    await frame.locator('main section').first().click({ position: { x: 5, y: 5 } });
    const selected = await host.waitForFunction(() => window.messages.find(message => message.type === 'select')).then(handle => handle.jsonValue());
    assert.match(selected.at, /^app\/blocks\/Hero\.tsx:\d+:\d+$/);
    assert.match(new URL(await frame.locator('body').evaluate(() => location.href)).pathname, /^\/d\/[^/]+\/[^/]+\/$/);
    await host.close();
    return { selected: selected.at };
  });

  assert.deepEqual(pageErrors.filter(message => !/Hero exploded/.test(message)), []);
} finally {
  await browser.close();
  await as(owner)('mutation($id: String!) { archiveStudioDesign(id: $id) { status } }', { id: design.id }).catch(() => undefined);
}

console.log(JSON.stringify({ ok: true, design: design.id, steps }, null, 2));
