import assert from 'node:assert/strict';
import { studioGraph } from './studio-graph.mjs';

const base = process.env.STUDIO_URL ?? `http://localhost:${process.env.STUDIO_PORT ?? 3105}`;
const key = process.env.COMMERCE_INTERNAL_KEY;
const store = process.env.STUDIO_VERIFY_STORE ?? 'northside';
const owner = { kind: 'person', name: 'Verify Owner', personId: 'verify-1' };
const runId = `verify-browser-${Date.now()}`;
const steps = [];
let id = 0;

if (!key) throw new Error('COMMERCE_INTERNAL_KEY is required');

const graph = studioGraph({ base, key });
const as = actor => (query, variables) => graph(query, variables, { store, actor });

async function step(name, work) {
  const started = performance.now();
  const detail = await work();
  steps.push({ name, ms: Math.round(performance.now() - started) });
  console.log(`✓ ${name} (${steps.at(-1).ms} ms)${detail ? ` ${detail}` : ''}`);
}

const design = (await as(owner)('mutation { createStudioDesign(name: "Browser check", brand: { primary: "#14532D" }) { id } }')).createStudioDesign;

async function rpc(path, method, params, headers = {}) {
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
  });
  const json = await response.json();
  if (json.error) throw new Error(JSON.stringify(json.error));
  return json.result;
}

async function terminal(command) {
  const result = await rpc('/api/agent/studio/mcp', 'tools/call', { name: 'terminal', arguments: { command }, _meta: { 'endofszn/runId': runId } }, { 'x-internal-key': key, 'x-studio-store': store, 'x-studio-design': design.id, 'x-studio-person-name': 'Verify Owner' });
  return { text: result.content.find(item => item.type === 'text')?.text ?? '', images: result.content.filter(item => item.type === 'image'), isError: Boolean(result.isError) };
}

try {
  await step('studio open shows the page outline with source lines and where the phone screen ends', async () => {
    const answer = await terminal('studio open / --phone');
    assert.match(answer.text, /^Opened \//);
    assert.match(answer.text, /e\d+ heading h1 "Made in small runs"\s+app\/blocks\/Hero\.tsx:\d+/);
    assert.match(answer.text, /--- end of the screen on this phone ---/);
    assert.match(answer.text, /link "Shop new arrivals" → \/collections\/all/);
    assert.doesNotMatch(answer.text, /eyJ/);
    return `${answer.text.split('\n').length} lines`;
  });

  await step('a click by visible name follows the link, and back returns', async () => {
    const answer = await terminal('studio click "Shop new arrivals"');
    assert.match(answer.text, /^Clicked e\d+ link "Shop new arrivals"/);
    assert.match(answer.text, /Settled in \d+ ms · \/collections\/all on a phone/);
    assert.match((await terminal('studio back')).text, /· \/ on a phone/);
  });

  await step('adding to the cart on a product page opens the cart, and it is said what changed', async () => {
    await terminal('studio open /products/essential-heavyweight-tee');
    const added = await terminal('studio click "Add to cart"');
    assert.match(added.text, /Clicked e\d+ button "Add to cart"/);
    assert.match(added.text, /Changes: .*(dialog|Checkout|Cart, 1 item)/);
    return added.text.split('\n').find(line => line.startsWith('Changes'));
  });

  await step('the steps just taken save as a flow in the design, and the flow replays', async () => {
    const saved = await terminal('studio flow save add-to-cart');
    assert.match(saved.text, /^Saved tests\/flows\/add-to-cart\.json \(\d+ steps; it runs in every version check\)/);
    assert.match(saved.text, /click button "Add to cart"/);
    assert.match((await terminal('studio flow list')).text, /^add-to-cart$/m);
    const run = await terminal('studio flow run add-to-cart');
    assert.match(run.text, /^Flow add-to-cart passed on a phone:/);
  });

  await step('several matches are listed with their context, and phones refuse hover', async () => {
    await terminal('studio open /');
    await terminal(`studio eval "document.querySelector('main').insertAdjacentHTML('afterbegin', '<section><h2>One</h2><button>Twin</button></section><section><h2>Two</h2><button>Twin</button></section>')"`);
    const twins = await terminal('studio click "Twin"');
    assert.match(twins.text, /^2 things are called "Twin"\. Pick one by number, or narrow it with --in/);
    assert.match(twins.text, /button "Twin" in "One"/);
    assert.match((await terminal('studio click "Twin" --in "Two"')).text, /^Clicked e\d+ button "Twin"/);
    assert.match((await terminal('studio hover "Shop new arrivals"')).text, /Phones can't hover/);
  });

  await step('scrolling by screen, to a section and to the bottom', async () => {
    assert.match((await terminal('studio scroll down')).text, /^Scrolled down/);
    assert.match((await terminal('studio scroll-to "Shop by collection"')).text, /^Scrolled to e\d+ heading h2 "Shop by collection"/);
    assert.match((await terminal('studio scroll bottom')).text, /^Scrolled to the bottom \(\d+px tall\)/);
  });

  await step('screenshots come back as pictures, and inspect explains an element', async () => {
    const shot = await terminal('studio screenshot / --desktop');
    assert.equal(shot.images.length, 1);
    assert.match(shot.text, /^Screenshot of \/ on a desktop/);
    const ref = shot.text.match(/(e\d+) heading h1/)[1];
    const inspected = await terminal(`studio inspect ${ref}`);
    assert.match(inspected.text, /"contrast": "\d+\.\d\d:1 \(passes WCAG AA/);
    assert.match(inspected.text, /"source": "app\/blocks\/Hero\.tsx:\d+:\d+"/);
  });

  await step('compare shows the draft next to an older version', async () => {
    await terminal("sed -i 's/tracking-tight md:text-6xl/tracking-tight md:text-7xl/' app/blocks/Hero.tsx");
    await terminal('studio save "Bigger hero"');
    const compared = await terminal('studio compare 1 / --phone');
    assert.equal(compared.images.length, 2);
  });

  await step('studio check builds the draft from the store alone and passes the smoke tests, contract and flows', async () => {
    const checked = await terminal('studio check');
    assert.match(checked.text, /^Checks passed for [0-9a-f]{8}: Built \d+ pages/, checked.text);
    assert.match(checked.text, /✓ adding to the cart works/);
    assert.match(checked.text, /✓ flow add-to-cart/);
    const versions = (await as(owner)('query($design: String!) { studioDesignVersions(design: $design, take: 1) { number checks { status } } }', { design: design.id })).studioDesignVersions;
    return checked.text.split('\n')[1] + ` · version checks ${versions[0].checks?.status ?? 'running'}`;
  });

  await step('the review tools run in the studio and accept preview links', async () => {
    const { tools } = await rpc('/api/agent/review/mcp', 'tools/list', {});
    assert.deepEqual(tools.map(tool => tool.name).sort(), ['audit_page', 'capture_page']);
    const link = (await as(owner)('query($design: String!) { studioDesignPreview(design: $design) { url } }', { design: design.id })).studioDesignPreview;
    const shot = await rpc('/api/agent/review/mcp', 'tools/call', { name: 'capture_page', arguments: { url: link.url, devices: ['mobile'] } });
    assert.equal(shot.content.filter(item => item.type === 'image').length, 1);
    assert.doesNotMatch(shot.content[0].text, /eyJ/);
    const audit = await rpc('/api/agent/review/mcp', 'tools/call', { name: 'audit_page', arguments: { url: link.url, devices: ['mobile'] } });
    const report = JSON.parse(audit.content[0].text);
    assert.equal(report.devices[0].device, 'mobile');
    assert.ok(Array.isArray(report.devices[0].accessibility));
  });
} finally {
  await as({ kind: 'assistant', name: 'Builder', runId })('mutation($design: String!) { endStudioRun(design: $design, outcome: "finished") { number } }', { design: design.id }).catch(() => undefined);
  await as(owner)('mutation($id: String!) { archiveStudioDesign(id: $id) { status } }', { id: design.id }).catch(() => undefined);
}

console.log(JSON.stringify({ ok: true, design: design.id, steps }, null, 2));
