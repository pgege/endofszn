import assert from 'node:assert/strict';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';
import { studioGraph } from './studio-graph.mjs';

const studio = process.env.STUDIO_URL ?? 'http://localhost:3105';
const commerce = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const key = process.env.COMMERCE_INTERNAL_KEY;
const stamp = Date.now();
const runId = `assistant-run-${stamp}`;
const steps = [];
let id = 0;

if (!key) throw new Error('COMMERCE_INTERNAL_KEY is required');

async function step(name, work) {
  const started = performance.now();
  const detail = await work();
  steps.push({ name, ms: Math.round(performance.now() - started) });
  console.log(`✓ ${name} (${steps.at(-1).ms} ms)${detail ? ` ${detail}` : ''}`);
}

const graph = studioGraph({ base: studio, key });
const verifier = { kind: 'person', name: 'Verify Owner' };
const inStore = (query, variables) => graph(query, variables, { store: 'northside', actor: verifier });
const archive = id => inStore('mutation($id: String!) { archiveStudioDesign(id: $id) { status } }', { id });
const hero = async design => (await inStore('query($design: String!) { studioDesignFile(design: $design, path: "app/blocks/Hero.tsx") { text } }', { design })).studioDesignFile.text;

async function admin(token, storeToken, query, variables) {
  const response = await fetch(`${commerce}/admin-api`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'vendure-token': storeToken },
    body: JSON.stringify({ query, variables }),
  });
  return response.json();
}

async function exchange(parent, store, conversation) {
  const response = await fetch(`${commerce}/internal/assistant-sessions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-key': key },
    body: JSON.stringify({ session: parent, actor: 'merchant-assistant', conversation, store }),
  });
  return { status: response.status, body: await response.json() };
}

async function command(session, design, line, run = runId) {
  const response = await fetch(`${commerce}/api/agent/mcp/merchant`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${session}` },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: ++id,
      method: 'tools/call',
      params: {
        name: 'run_mutation',
        arguments: { document: 'mutation($design: String!, $command: String!) { runStudioCommand(design: $design, command: $command) { output } }', variables: { design, command: line }, description: line },
        _meta: { 'endofszn/assistantSession': session, 'endofszn/runId': run },
      },
    }),
  });
  const json = await response.json();
  if (json.error) throw new Error(JSON.stringify(json.error));
  const approval = json.result.structuredContent?.kaboo_approval ?? null;
  const text = json.result.content?.[0]?.text ?? '';
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {}
  return { approval, output: body?.data?.runStudioCommand?.output ?? null, error: body?.errors?.[0]?.message ?? (json.result.isError ? text : null) };
}

const owner = await signInWithTestIssuer({ api: 'admin-api', email: 'admin@northside.test' });
const north = await (await fetch(`${commerce}/api/commerce/storefront?store=northside`)).json();
const me = await admin(owner.token, north.token, '{ activeAdministrator { id } }');
const ownerKey = `admin:${me.data.activeAdministrator.id}`;
const conversation = `${ownerKey}:assistant-${stamp}`;
const design = (await inStore('mutation($name: String!) { createStudioDesign(name: $name) { id } }', { name: 'Assistant check' })).createStudioDesign;
let session;
let variation;

try {
  const EDIT = "sed -i 's/tracking-tight md:text-6xl/tracking-tight md:text-7xl/' app/blocks/Hero.tsx";

  await step('a platform run that edits lets go of the design when it ends', async () => {
    const setup = { kind: 'platform', name: 'Verify setup', runId: `verify-setup-${stamp}` };
    const run = (query, variables = {}) => graph(query, variables, { store: 'northside', actor: setup });
    await run('mutation($design: String!, $command: String!) { runStudioCommand(design: $design, command: $command) { exitCode } }', { design: design.id, command: "printf '\\n' >> DESIGN.md" });
    await run('mutation { endStudioRun(summary: "Setup", outcome: "finished") { design } }');
    const status = await inStore('mutation($design: String!) { runStudioCommand(design: $design, command: "studio status") { output } }', { design: design.id });
    assert.match(status.runStudioCommand.output, /Nobody is writing to it right now/, status.runStudioCommand.output);
  });

  await step('reading the design runs without asking', async () => {
    const issued = await exchange(owner.token, north.token, conversation);
    assert.equal(issued.status, 200, JSON.stringify(issued.body));
    session = issued.body.token;
    const status = await command(session, design.id, 'studio status');
    assert.equal(status.approval, null, JSON.stringify(status));
    assert.match(status.output ?? '', /^Design "Assistant check" \(id [0-9a-f-]{36}\) in northside/, JSON.stringify(status));
  });

  await step('the first edit asks the person to let the assistant edit this design, once or for this chat', async () => {
    const first = await command(session, design.id, EDIT);
    assert.ok(first.approval?.request, JSON.stringify(first));
    assert.deepEqual(first.approval.scopes, ['once', 'thread']);
    assert.match(first.approval.subject.label, /editing this design's code/);
    const decided = await fetch(`${commerce}/internal/approvals/${encodeURIComponent(first.approval.request)}/decision`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-internal-key': key },
      body: JSON.stringify({ owner: ownerKey, conversation, decision: 'approved', scope: 'thread' }),
    });
    assert.equal(decided.status, 200);
  });

  await step('once allowed for the chat, edits run on the design for the person', async () => {
    const edit = await command(session, design.id, EDIT);
    assert.match(edit.output ?? '', /Changed: app\/blocks\/Hero\.tsx/, JSON.stringify(edit));
  });

  await step('a turn that resumes in a new run keeps editing, while another chat waits', async () => {
    const resumed = await command(session, design.id, "sed -i 's/tracking-tight md:text-7xl/tracking-tighter md:text-7xl/' app/blocks/Hero.tsx", `${runId}-resumed`);
    assert.match(resumed.output ?? '', /Changed: app\/blocks\/Hero\.tsx/, JSON.stringify(resumed));
    const other = await exchange(owner.token, north.token, `${conversation}-other`);
    assert.equal(other.status, 200, JSON.stringify(other.body));
    const waiting = await command(other.body.token, design.id, 'cat app/blocks/Hero.tsx', `${runId}-other`);
    assert.equal(waiting.approval, null, JSON.stringify(waiting));
    assert.match(waiting.error ?? '', /An assistant is working on this design/, JSON.stringify(waiting));
  });

  await step('staff can’t run studio commands', async () => {
    await admin(owner.token, north.token, 'mutation($input: InviteStoreMemberInput!) { inviteStoreMember(input: $input) { id } }', { input: { emailAddress: `assistant-staff-${stamp}@example.com`, role: 'STAFF' } });
    const staff = await signInWithTestIssuer({ api: 'admin-api', email: `assistant-staff-${stamp}@example.com`, givenName: 'Sam' });
    const staffMe = await admin(staff.token, north.token, '{ activeAdministrator { id } }');
    const issued = await exchange(staff.token, north.token, `admin:${staffMe.data.activeAdministrator.id}:assistant-${stamp}`);
    assert.equal(issued.status, 200, JSON.stringify(issued.body));
    const refused = await command(issued.body.token, design.id, 'studio status');
    assert.equal(refused.output, null);
    assert.equal(refused.approval, null, 'staff are refused before anyone is asked');
    assert.match(refused.error ?? '', /role in this store doesn't allow editing this design's code/, JSON.stringify(refused));
  });

  await step('variations get their own design id and build under the same chat approval', async () => {
    const made = await command(session, design.id, 'studio variation new bold');
    variation = made.output?.match(/^Variation bold is ready as design ([0-9a-f-]{36})/)?.[1];
    assert.ok(variation, JSON.stringify(made));
    const helper = await command(session, variation, "sed -i 's/md:text-7xl/md:text-8xl/' app/blocks/Hero.tsx");
    assert.equal(helper.approval, null);
    assert.match(helper.output ?? '', /Changed: app\/blocks\/Hero\.tsx/, JSON.stringify(helper));
    assert.match(await hero(design.id), /md:text-7xl/);
    assert.match(await hero(variation), /md:text-8xl/);
  });

  await step('the person’s pick becomes the design, and the others go', async () => {
    const listed = await command(session, design.id, 'studio variation list');
    assert.match(listed.output ?? '', new RegExp(`^bold · design ${variation} · draft [0-9a-f]{8}`, 'm'), JSON.stringify(listed));
    const used = await command(session, design.id, 'studio variation use bold');
    assert.match(used.output ?? '', /^The design now matches variation bold \(version \d+\)/, JSON.stringify(used));
    assert.match(await hero(design.id), /md:text-8xl/);
    await command(session, design.id, 'studio variation drop bold');
    assert.equal((await inStore('{ studioDesigns { name } }')).studioDesigns.some(entry => entry.name.endsWith('· bold')), false);
  });

  await step('ending the run versions what it changed', async () => {
    const end = async run => (await graph('mutation($run: String!) { endStudioRun(run: $run, outcome: "finished") { design version { number message } } }', { run }, { store: 'northside', actor: { kind: 'platform', name: 'Verify' } })).endStudioRun;
    await end(`${runId}-resumed`);
    const ended = await end(runId);
    const versions = (await inStore('query($design: String!) { studioDesignVersions(design: $design, take: 3) { number message author { kind name } } }', { design: design.id })).studioDesignVersions;
    assert.ok(versions.some(version => version.author.kind === 'assistant'), JSON.stringify(versions));
    return `${ended.length} cut at the end · latest v${versions[0].number} "${versions[0].message}"`;
  });
} finally {
  await archive(design.id).catch(() => undefined);
}

console.log(JSON.stringify({ ok: true, design: design.id, steps }, null, 2));
