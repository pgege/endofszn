import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const base = process.env.STUDIO_URL ?? `http://localhost:${process.env.STUDIO_PORT ?? 3105}`;
const key = process.env.COMMERCE_INTERNAL_KEY;
const store = process.env.STUDIO_VERIFY_STORE ?? 'northside';
const owner = { kind: 'person', name: 'Verify Owner', personId: 'verify-1' };
const runId = `verify-terminal-${Date.now()}`;
const steps = [];
let id = 0;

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
  steps.push({ name, ms: Math.round(performance.now() - started) });
  console.log(`✓ ${name} (${steps.at(-1).ms} ms)${detail ? ` ${detail}` : ''}`);
}

const design = await call('POST', '/designs', { store, name: 'Terminal check', actor: owner, from: { kind: 'template', brand: { primary: '#7C2D12' } } });

async function rpc(method, params) {
  const response = await fetch(`${base}/api/agent/studio/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'x-internal-key': key,
      'x-studio-store': store,
      'x-studio-design': design.id,
      'x-studio-person': 'verify-1',
      'x-studio-person-name': 'Verify Owner',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
  });
  const json = await response.json();
  if (json.error) throw new Error(JSON.stringify(json.error));
  return json.result;
}

async function terminal(command) {
  const result = await rpc('tools/call', { name: 'terminal', arguments: { command }, _meta: { 'endofszn/runId': runId } });
  return { text: result.content[0].text, isError: Boolean(result.isError), meta: result._meta ?? {} };
}

const browser = await chromium.launch();
try {
  await step('the studio offers one terminal tool', async () => {
    const { tools } = await rpc('tools/list', {});
    assert.deepEqual(tools.map(tool => tool.name), ['terminal']);
    assert.match(tools[0].description, /studio help/);
  });

  const page = await browser.newPage();
  await page.goto((await call('POST', `/designs/${design.id}/preview-link`, {})).url);
  await page.locator('main h1').first().waitFor({ timeout: 60_000 });

  await step('an edit comes back with the files, the draft, the rendered preview, types and lint', async () => {
    const answer = await terminal("sed -i 's/tracking-tight md:text-6xl/tracking-tighter md:text-7xl/' app/blocks/Hero.tsx");
    assert.equal(answer.isError, false);
    assert.match(answer.text, /^\(no output\)\n— exit 0 in \d+\.\d s/m);
    assert.match(answer.text, /Changed: app\/blocks\/Hero\.tsx/);
    assert.match(answer.text, /Draft: [0-9a-f]{8} \(was [0-9a-f]{8}\)/);
    assert.match(answer.text, /Preview: rendered [0-9a-f]{8} on \/ in \d+ ms, no errors/);
    assert.match(answer.text, /Types: no errors/);
    assert.match(answer.text, /Lint \(changed files\): no errors/);
    assert.equal(answer.meta['endofszn/label'], 'Edited Hero.tsx');
    return answer.text.split('\n').slice(2, 4).join(' | ');
  });

  await step('a shell line that also runs studio commands runs each part in order', async () => {
    const answer = await terminal('head -1 STOREFRONT.md; studio status');
    assert.equal(answer.isError, false);
    assert.match(answer.text, /^\$ head -1 STOREFRONT\.md\n.+\n— exit 0/m);
    assert.match(answer.text, /\$ studio status\n/);
    assert.match(answer.text, /Template \d+\.\d+\.\d+, storefront kit/);
  });

  await step('type errors anywhere in the project come back', async () => {
    const answer = await terminal("printf 'export const price: number = \"free\";\\n' > app/lib/price.ts");
    assert.match(answer.text, /Types: 1 error\n {2}app\/lib\/price\.ts:1:\d+ TS2322 /);
    await terminal('rm app/lib/price.ts');
  });

  await step('lint errors in the changed files come back, including accessibility', async () => {
    const answer = await terminal("sed -i 's#<section className=\"bg-inverse text-inverse-foreground\">#<section className=\"bg-inverse text-inverse-foreground\"><img src=\"/studio/sample.svg\" />#' app/blocks/Hero.tsx");
    assert.match(answer.text, /Lint \(changed files\): \d+ errors?\n {2}app\/blocks\/Hero\.tsx:\d+:\d+ jsx-a11y\/alt-text/);
    await terminal("sed -i 's#<img src=\"/studio/sample.svg\" />##' app/blocks/Hero.tsx");
  });

  await step('studio diff shows the change against the latest version, from the store', async () => {
    const answer = await terminal('studio diff');
    assert.match(answer.text, /1 file changed since version 1/);
    assert.match(answer.text, /^-.*tracking-tight md:text-6xl/m);
    assert.match(answer.text, /^\+.*tracking-tighter md:text-7xl/m);
  });

  await step('studio save, versions and status work on the version store', async () => {
    assert.match((await terminal('studio save "Tighter hero heading"')).text, /^Saved version 2: Tighter hero heading$/);
    assert.match((await terminal('studio save')).text, /Nothing to save/);
    const versions = (await terminal('studio versions')).text.split('\n');
    assert.match(versions[0], /^v2 · .* · Builder for Verify Owner · Tighter hero heading/);
    assert.match(versions[1], /^v1 · .* · Verify Owner · Created from the storefront template/);
    assert.match((await terminal('studio status')).text, /Design "Terminal check" \(id [0-9a-f-]{36}\) in northside \(active\)\nDraft [0-9a-f]{8}; latest version 2/);
  });

  await step('long output keeps its head, tail and error lines', async () => {
    const answer = await terminal('for i in $(seq 1 3000); do echo "line $i"; if [ $i = 1500 ]; then echo "error: something broke at 1500" >&2; fi; done; seq 3001 3010');
    assert.match(answer.text, /lines left out, keeping 1 that mention errors:\nerror: something broke at 1500/);
    assert.match(answer.text, /^line 1$/m);
    assert.match(answer.text, /^3010$/m);
    assert.match(answer.text, /No files changed\./);
  });

  await step('failing commands report their exit code', async () => {
    const answer = await terminal('ls no-such-folder');
    assert.match(answer.text, /— exit 2 in/);
    assert.equal(answer.meta['endofszn/label'], 'Looked at the code');
  });

  await step('long commands run in the background and can be followed', async () => {
    const started = await terminal('studio bg "sleep 1; echo built > app/built.txt; echo done"');
    const task = started.text.match(/Started task ([0-9a-f]{6})/)[1];
    let status = '';
    for (let attempt = 0; attempt < 20 && !/finished/.test(status); attempt++) {
      await new Promise(resolve => setTimeout(resolve, 500));
      status = (await terminal(`studio bg-status ${task}`)).text;
    }
    assert.match(status, /done\n— finished with exit 0/);
    const next = await terminal('true');
    assert.match(next.text, /Changed: app\/built\.txt/);
  });

  await step('studio restore makes an older version the draft again, as a new version', async () => {
    const answer = await terminal('studio restore 1');
    assert.match(answer.text, /^Restored version 1 as version 3\./);
    await page.waitForFunction(() => document.querySelector('main h1')?.className.includes('md:text-6xl'));
  });

  await step('unknown studio commands explain themselves', async () => {
    const answer = await terminal('studio frobnicate');
    assert.equal(answer.isError, true);
    assert.match(answer.text, /There is no studio frobnicate command/);
    assert.match(answer.text, /studio diff/);
  });
} finally {
  await browser.close();
  await call('POST', `/designs/${design.id}/run-ended`, { actor: { kind: 'builder', name: 'Builder', runId }, outcome: 'finished' }).catch(() => undefined);
  await call('PATCH', `/designs/${design.id}`, { status: 'archived' }).catch(() => undefined);
}

console.log(JSON.stringify({ ok: true, design: design.id, steps }, null, 2));
