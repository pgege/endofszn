import assert from 'node:assert/strict';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';

const studio = process.env.STUDIO_URL ?? 'http://localhost:3105';
const commerce = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const key = process.env.COMMERCE_INTERNAL_KEY;
const stamp = Date.now();
const steps = [];
let id = 0;

if (!key) throw new Error('COMMERCE_INTERNAL_KEY is required');

async function step(name, work) {
  const started = performance.now();
  const detail = await work();
  steps.push({ name, ms: Math.round(performance.now() - started) });
  console.log(`✓ ${name} (${steps.at(-1).ms} ms)${detail ? ` ${detail}` : ''}`);
}

async function internal(path, store, method = 'GET', body) {
  const response = await fetch(`${studio}/internal/studio${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-internal-key': key, 'x-studio-store': store },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(`${method} ${path} → ${response.status} ${JSON.stringify(data)}`);
  return data;
}

async function admin(token, storeToken, query, variables) {
  const response = await fetch(`${commerce}/admin-api`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'vendure-token': storeToken },
    body: JSON.stringify({ query, variables }),
  });
  return response.json();
}

async function exchange(parent, store, conversation, design) {
  const response = await fetch(`${commerce}/internal/assistant-sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-key': key },
    body: JSON.stringify({ session: parent, actor: 'builder-assistant', conversation, store, ...(design ? { design } : {}) }),
  });
  return { status: response.status, body: await response.json() };
}

async function tool(url, name, args, session, meta = {}) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${session}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args, _meta: { 'endofszn/assistantSession': session, ...meta } } }),
  });
  const json = await response.json();
  if (json.error) throw new Error(JSON.stringify(json.error));
  return { text: json.result.content?.[0]?.text ?? '', structured: json.result.structuredContent ?? null, isError: Boolean(json.result.isError) };
}

const owner = await signInWithTestIssuer({ api: 'admin-api', email: 'admin@northside.test' });
const north = await (await fetch(`${commerce}/api/commerce/storefront?store=northside`)).json();
const me = await admin(owner.token, north.token, '{ activeAdministrator { id } }');
const ownerKey = `admin:${me.data.activeAdministrator.id}`;
const conversation = `${ownerKey}:builder-${stamp}`;
const design = await internal('/designs', 'northside', 'POST', { store: 'northside', name: 'Builder check', actor: { kind: 'person', name: 'Verify Owner' }, from: { kind: 'template' } });
let session;

try {
  await step('an owner gets a builder session bound to one of their designs', async () => {
    const issued = await exchange(owner.token, north.token, conversation, design.id);
    assert.equal(issued.status, 200, JSON.stringify(issued.body));
    session = issued.body.token;
  });

  await step('a builder session needs a design from the same store', async () => {
    const none = await exchange(owner.token, north.token, `${conversation}-x`);
    assert.equal(none.status, 403);
    const elsewhere = await internal('/designs', 'summit', 'POST', { store: 'summit', name: 'Other store', actor: { kind: 'person', name: 'Verify' }, from: { kind: 'template' } }).catch(() => null);
    if (elsewhere) {
      const crossed = await exchange(owner.token, north.token, `${conversation}-y`, elsewhere.id);
      assert.equal(crossed.status, 403);
      await internal(`/designs/${elsewhere.id}`, 'summit', 'PATCH', { status: 'archived' });
    }
  });

  await step('staff can’t use the builder', async () => {
    await admin(owner.token, north.token, 'mutation($input: InviteStoreMemberInput!) { inviteStoreMember(input: $input) { id } }', { input: { emailAddress: `builder-staff-${stamp}@example.com`, role: 'STAFF' } });
    const staff = await signInWithTestIssuer({ api: 'admin-api', email: `builder-staff-${stamp}@example.com`, givenName: 'Sam' });
    const refused = await exchange(staff.token, north.token, `admin:staff-${stamp}`, design.id);
    assert.equal(refused.status, 403);
    assert.match(JSON.stringify(refused.body), /owners/);
  });

  let request;
  await step('the first terminal command asks the person to let the builder edit this design in this chat', async () => {
    const first = await tool(`${studio}/api/agent/studio/mcp`, 'terminal', { command: 'studio status' }, session);
    request = first.structured?.kaboo_approval;
    assert.ok(request?.request, first.text);
    assert.deepEqual(request.scopes, ['thread']);
    assert.match(request.subject.label, /editing this design's code/);
    const again = await tool(`${studio}/api/agent/studio/mcp`, 'terminal', { command: 'studio status' }, session);
    assert.equal(again.structured?.kaboo_approval?.request, request.request);
  });

  await step('once approved for the chat, commands run as the owner', async () => {
    const decided = await fetch(`${commerce}/internal/approvals/${encodeURIComponent(request.request)}/decision`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-key': key },
      body: JSON.stringify({ owner: ownerKey, conversation, decision: 'approved', scope: 'thread' }),
    });
    assert.equal(decided.status, 200);
    const status = await tool(`${studio}/api/agent/studio/mcp`, 'terminal', { command: 'studio status' }, session, { 'endofszn/runId': `builder-run-${stamp}` });
    assert.match(status.text, /^Design "Builder check" \(id [0-9a-f-]{36}\) in northside/);
    const edit = await tool(`${studio}/api/agent/studio/mcp`, 'terminal', { command: "sed -i 's/tracking-tight md:text-6xl/tracking-tight md:text-7xl/' app/blocks/Hero.tsx" }, session, { 'endofszn/runId': `builder-run-${stamp}` });
    assert.match(edit.text, /Changed: app\/blocks\/Hero\.tsx/);
  });

  await step('the builder runs only picture, content and publishing changes in commerce', async () => {
    const mutation = await tool(`${commerce}/api/agent/mcp/merchant`, 'run_mutation', { document: 'mutation { updateStoreProfile(input: { name: "Hijacked" }) { name } }', description: 'test' }, session);
    assert.equal(mutation.isError, true);
    assert.match(mutation.text, /The builder can't run updateStoreProfile/);
    const query = await tool(`${commerce}/api/agent/mcp/merchant`, 'run_query', { document: '{ activeChannel { code } }' }, session);
    assert.match(query.text, /northside/);
  });

  await step('variations: a scratch copy with its own workspace, chosen into the design', async () => {
    const made = await tool(`${studio}/api/agent/studio/mcp`, 'terminal', { command: 'studio variation new bold' }, session, { 'endofszn/runId': `builder-run-${stamp}` });
    assert.match(made.text, /^Variation bold is ready/);
    const helper = await tool(`${studio}/api/agent/studio/mcp`, 'terminal', { command: "sed -i 's/md:text-7xl/md:text-8xl/' app/blocks/Hero.tsx" }, session, { 'endofszn/runId': `helper-${stamp}`, 'endofszn/variation': 'bold' });
    assert.match(helper.text, /Changed: app\/blocks\/Hero\.tsx/);
    const main = await internal(`/designs/${design.id}/tree`, 'northside');
    const hero = main.files.find(file => file.path === 'app/blocks/Hero.tsx');
    const { blobs } = await internal(`/designs/${design.id}/blobs`, 'northside', 'POST', { hashes: [hero.hash] });
    assert.match(blobs[hero.hash].text, /md:text-7xl/);
    await internal(`/designs/${design.id}/run-ended`, 'northside', 'POST', { actor: { kind: 'builder', name: 'Builder', runId: `builder-run-${stamp}` }, outcome: 'finished' });
    const used = await tool(`${studio}/api/agent/studio/mcp`, 'terminal', { command: 'studio variation use bold' }, session, { 'endofszn/runId': `builder-run-2-${stamp}` });
    assert.match(used.text, /^The design now matches variation bold \(version \d+\)/);
    assert.match((await tool(`${studio}/api/agent/studio/mcp`, 'terminal', { command: 'studio variation list' }, session)).text, /^bold · draft/);
    await tool(`${studio}/api/agent/studio/mcp`, 'terminal', { command: 'studio variation drop bold' }, session);
    assert.equal((await internal('/designs', 'northside')).some(entry => entry.name.endsWith('· bold')), false);
  });
} finally {
  await internal(`/designs/${design.id}/run-ended`, 'northside', 'POST', { actor: { kind: 'builder', name: 'Builder', runId: `builder-run-2-${stamp}` }, outcome: 'finished' }).catch(() => undefined);
  await internal(`/designs/${design.id}`, 'northside', 'PATCH', { status: 'archived' }).catch(() => undefined);
}

console.log(JSON.stringify({ ok: true, design: design.id, steps }, null, 2));
