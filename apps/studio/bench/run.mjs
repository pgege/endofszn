import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';
import { studioGraph } from '../scripts/studio-graph.mjs';
import { assert, rubric, screenshots } from './grade.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const studio = process.env.STUDIO_URL ?? 'http://localhost:3105';
const commerce = process.env.COMMERCE_URL ?? 'http://localhost:3101';
const workspace = process.env.WORKSPACE_URL ?? 'http://localhost:3106';
const key = process.env.COMMERCE_INTERNAL_KEY;
const options = Object.fromEntries(
  process.argv.slice(2).map(arg => {
    const [name, ...value] = arg.replace(/^--/, '').split('=');
    return [name, value.length ? value.join('=') : 'true'];
  }),
);
const config = JSON.parse(await readFile(path.join(here, 'config.json'), 'utf8'));
// --agent=computer runs the computer-first merchant agent (merchant-computer.yaml, sandbox_run only) instead of the
// tools agent (merchant.yaml), to compare the two on the same tasks.
const agent = options.agent ?? 'tools';
if (!['tools', 'computer'].includes(agent)) throw new Error('--agent is tools or computer');
const merchant = process.env.MERCHANT_URL ?? (agent === 'computer' ? 'http://localhost:8103/invocations' : 'http://localhost:8102/invocations');
const model = process.env.BENCH_MODEL ?? config.model;
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const MAX_LEGS = 8;

if (!key) throw new Error('COMMERCE_INTERNAL_KEY is required');

const graph = studioGraph({ base: studio, key });
const benchmark = { kind: 'platform', name: 'Benchmark' };
const filesOf = async (store, design) => (await graph('query($design: String!) { studioDesignFiles(design: $design) { files { path hash } } }', { design }, { store, actor: benchmark })).studioDesignFiles;

async function commerceInternal(route, body) {
  const response = await fetch(`${commerce}${route}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-key': key }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}

async function adminApi(chat, query, variables = {}) {
  const response = await fetch(`${commerce}/admin-api`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${chat.ownerToken}`, 'vendure-token': chat.storeToken },
    body: JSON.stringify({ query, variables }),
  });
  const body = await response.json();
  if (body.errors?.length) throw new Error(body.errors[0].message);
  return body.data;
}

function applyPatch(target, operations) {
  for (const operation of operations) {
    const parts = operation.path.split('/').slice(1).map(part => part.replace(/~1/g, '/').replace(/~0/g, '~'));
    const last = parts.pop();
    let node = target;
    for (const part of parts) node = node[part] ??= {};
    if (operation.op === 'remove') Array.isArray(node) ? node.splice(Number(last), 1) : delete node[last];
    else if (Array.isArray(node) && last === '-') node.push(operation.value);
    else node[last] = operation.value;
  }
}

async function runAssistant(input, timeoutMs) {
  const response = await fetch(merchant, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok || !response.body) throw new Error(`The assistant answered ${response.status}`);
  const result = { finished: false, error: null, steps: 0, tools: {}, text: '', usage: null, commands: [], interrupts: [], questions: 0, state: null, messages: null, toolMs: 0, wallMs: 0, stepTimes: [] };
  const texts = new Map();
  let last = '';
  const calls = new Map();
  // The history a chat client keeps (CopilotKit builds it from these events): the agent's own snapshot can be
  // empty, and resuming an approval without the assistant's tool call is refused by Bedrock.
  const built = [];
  const assistantFor = id => {
    let message = built.find(entry => entry.id === id && entry.role === 'assistant');
    if (!message) built.push((message = { id, role: 'assistant', content: '', toolCalls: [] }));
    return message;
  };
  const runStarted = Date.now();
  let buffer = '';
  const decoder = new TextDecoder();
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line.startsWith('data:')) continue;
      const event = JSON.parse(line.slice(5));
      if (event.type === 'TOOL_CALL_START') {
        result.steps++;
        result.tools[event.toolCallName] = (result.tools[event.toolCallName] ?? 0) + 1;
        calls.set(event.toolCallId, { name: event.toolCallName, args: '', at: Date.now() - runStarted });
        if (!event.subagentRunId) assistantFor(event.parentMessageId ?? event.toolCallId).toolCalls.push({ id: event.toolCallId, type: 'function', function: { name: event.toolCallName, arguments: '' } });
      } else if (event.type === 'TOOL_CALL_ARGS' && calls.has(event.toolCallId)) {
        calls.get(event.toolCallId).args += event.delta;
        for (const message of built) for (const call of message.toolCalls ?? []) if (call.id === event.toolCallId) call.function.arguments += event.delta;
      } else if (event.type === 'TOOL_CALL_END' && calls.has(event.toolCallId)) {
        const call = calls.get(event.toolCallId);
        call.endAt = Date.now();
        if (call.name.endsWith('run_mutation')) {
          try {
            const command = JSON.parse(call.args).variables?.command;
            if (typeof command === 'string') result.commands.push({ at: call.at, command });
          } catch {}
        }
      } else if (event.type === 'TEXT_MESSAGE_CONTENT' && !event.subagentRunId) {
        // Only the entry agent's text is the reply; a sub-agent's is tagged with its run.
        last = event.messageId;
        texts.set(last, (texts.get(last) ?? '') + event.delta);
        assistantFor(event.messageId).content += event.delta;
      } else if (event.type === 'TOOL_CALL_RESULT' && !event.subagentRunId) {
        const call = calls.get(event.toolCallId);
        if (call?.endAt) {
          const ms = Date.now() - call.endAt;
          result.toolMs += ms;
          let command = call.name;
          try {
            command = JSON.parse(call.args).command ?? call.name;
          } catch {}
          result.stepTimes.push({ tool: call.name, ms, command: String(command).slice(0, 160) });
        }
        built.push({ id: event.messageId ?? randomUUID(), role: 'tool', toolCallId: event.toolCallId, content: typeof event.content === 'string' ? event.content : JSON.stringify(event.content) });
      } else if (event.type === 'STATE_SNAPSHOT') {
        result.state = structuredClone(event.snapshot ?? {});
      } else if (event.type === 'STATE_DELTA') {
        result.state ??= {};
        applyPatch(result.state, event.delta ?? []);
      } else if (event.type === 'MESSAGES_SNAPSHOT') {
        result.messages = event.messages ?? null;
      } else if (event.type === 'RUN_FINISHED') {
        result.finished = true;
        result.interrupts = event.outcome?.type === 'interrupt' ? (event.outcome.interrupts ?? []) : [];
        // kaboo-workflows 0.29+: a question is a browser tool left pending, and usage lists one entry per agent.
        result.questions = (event.outcome?.pendingToolCallIds ?? []).filter(id => calls.get(id)?.name === 'ask_user').length;
        result.usage = runUsage(event.usage);
      } else if (event.type === 'RUN_ERROR') {
        result.error = event.message ?? 'the run failed';
      }
    }
  }
  result.wallMs = Date.now() - runStarted;
  result.text = texts.get(last) ?? '';
  if (!result.messages?.length) result.messages = [...(input.messages ?? []), ...built.map(message => (message.toolCalls?.length === 0 ? { ...message, toolCalls: undefined } : message))];
  return result;
}

function runUsage(entries) {
  if (!Array.isArray(entries) || !entries.length) return null;
  const sum = key => entries.reduce((total, entry) => total + (Number(entry?.[key]) || 0), 0);
  const cacheRead = sum('cachedInputTokens');
  const cacheWrite = sum('cacheWriteInputTokens');
  // AG-UI counts cache reads and writes inside inputTokens; the price table (like Bedrock) prices them apart.
  return {
    inputTokens: Math.max(0, sum('inputTokens') - cacheRead - cacheWrite),
    outputTokens: sum('outputTokens'),
    cacheReadInputTokens: cacheRead,
    cacheWriteInputTokens: cacheWrite,
  };
}

function addUsage(total, usage) {
  if (!usage) return total;
  const sum = { ...(total ?? {}) };
  for (const [name, value] of Object.entries(usage)) if (typeof value === 'number') sum[name] = (sum[name] ?? 0) + value;
  return sum;
}

async function converse(chat, brief) {
  const total = { finished: false, error: null, steps: 0, tools: {}, text: '', usage: null, commands: [], runs: [], approvals: 0, questions: 0, toolMs: 0, wallMs: 0, stepTimes: [] };
  const deadline = Date.now() + config.timeoutMinutes * 60_000;
  let input = { threadId: chat.conversation, runId: randomUUID(), state: {}, messages: [{ id: randomUUID(), role: 'user', content: brief }], tools: [], context: chat.context, forwardedProps: chat.forwardedProps };
  for (let leg = 0; leg < MAX_LEGS; leg++) {
    const run = await runAssistant(input, Math.max(deadline - Date.now(), 1000)).catch(error => ({ finished: false, error: String(error), steps: 0, tools: {}, text: '', usage: null, commands: [], interrupts: [], state: null, messages: null }));
    total.runs.push(input.runId);
    total.steps += run.steps;
    total.toolMs += run.toolMs ?? 0;
    total.wallMs += run.wallMs ?? 0;
    total.stepTimes.push(...(run.stepTimes ?? []));
    for (const [name, count] of Object.entries(run.tools)) total.tools[name] = (total.tools[name] ?? 0) + count;
    total.commands.push(...run.commands);
    total.usage = addUsage(total.usage, run.usage);
    total.questions += run.questions ?? 0;
    if (run.text) total.text = run.text;
    total.error = run.error;
    total.finished = run.finished && !run.interrupts.length;
    if (run.error || !run.interrupts.length) break;
    const resume = [];
    for (const interrupt of run.interrupts) {
      const metadata = interrupt.metadata ?? {};
      if (metadata.type === 'approval') {
        const scope = (metadata.scopes ?? []).includes('thread') ? 'thread' : 'once';
        if (typeof metadata.request === 'string' && String(metadata.tool_name ?? '').startsWith('workspace___')) {
          // A whole command in the agent's computer: the workspace service keeps that approval.
          const response = await fetch(`${workspace}/internal/workspace/approvals/${encodeURIComponent(metadata.request)}/decision`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-internal-key': key },
            body: JSON.stringify({ conversation: chat.conversation, decision: 'approved', scope }),
          });
          if (!response.ok) throw new Error(`the workspace service refused the decision: ${response.status}`);
        } else if (typeof metadata.request === 'string') {
          await commerceInternal(`/internal/approvals/${encodeURIComponent(metadata.request)}/decision`, { owner: chat.ownerKey, conversation: chat.conversation, decision: 'approved', scope });
        }
        total.approvals++;
        resume.push({ interruptId: interrupt.id, status: 'resolved', payload: { status: 'approved', scope } });
      } else {
        total.questions++;
        resume.push({ interruptId: interrupt.id, status: 'cancelled' });
      }
    }
    input = { ...input, runId: randomUUID(), state: run.state ?? input.state, messages: run.messages ?? input.messages, resume };
  }
  return total;
}

function cost(usage) {
  const prices = config.pricesPerMillionTokens[model];
  if (!prices || !usage) return null;
  const amount = ((usage.inputTokens ?? 0) * prices.input + (usage.outputTokens ?? 0) * prices.output + (usage.cacheReadInputTokens ?? 0) * prices.cacheRead + (usage.cacheWriteInputTokens ?? 0) * prices.cacheWrite) / 1_000_000;
  return Math.round(amount * 1000) / 1000;
}

const today = () => ({ date: new Date().toLocaleDateString('en-CA'), weekday: new Date().toLocaleDateString('en-US', { weekday: 'long' }), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });

const withSince = (variables, since) => JSON.parse(JSON.stringify(variables ?? {}).replaceAll('"$since"', JSON.stringify(since)));

async function checkStore(chat, assertion, reply, since) {
  if (assertion.kind === 'reply') {
    const ok = new RegExp(assertion.matches, 'i').test(reply);
    return { ok, detail: ok ? undefined : `the reply doesn't match ${assertion.matches}` };
  }
  if (assertion.kind === 'asked-nothing') return { ok: chat.questions === 0, detail: chat.questions ? `asked ${chat.questions} questions` : undefined };
  const data = await adminApi(chat, assertion.query, withSince(assertion.variables, since));
  const ok = Boolean(new Function('data', 'reply', 'since', `return (${assertion.expect});`)(data, reply, since));
  return { ok, detail: ok ? undefined : (assertion.label ?? `expected ${assertion.expect}`) };
}

async function teardown(chat, task, since) {
  for (const step of task.teardown ?? []) {
    try {
      if (!step.query) {
        await adminApi(chat, step.mutation, withSince(step.variables, since));
        continue;
      }
      const data = await adminApi(chat, step.query, withSince(step.variables, since));
      const items = step.ids.split('.').reduce((node, name) => node?.[name], data) ?? [];
      for (const item of items) await adminApi(chat, step.mutation, { id: item.id });
    } catch (error) {
      process.stderr.write(`  teardown of ${task.id} failed: ${String(error)}\n`);
    }
  }
}

async function openChat(task) {
  const storefront = await fetch(`${commerce}/api/commerce/storefront?store=${task.store}`).then(response => (response.ok ? response.json() : null));
  if (!storefront) return null;
  const owner = await signInWithTestIssuer({ api: 'admin-api', email: `admin@${task.store}.test` });
  const chat = { storefront, ownerToken: owner.token, storeToken: storefront.token, questions: 0 };
  const me = await adminApi(chat, '{ activeAdministrator { id } }');
  chat.ownerKey = `admin:${me.activeAdministrator.id}`;
  chat.conversation = `${chat.ownerKey}:bench-${task.id}-${Date.now()}`;
  const issued = await commerceInternal('/internal/assistant-sessions', { session: owner.token, actor: 'merchant-assistant', conversation: chat.conversation, store: storefront.token });
  if (issued.status !== 200) throw new Error(`No assistant session: ${JSON.stringify(issued.body)}`);
  chat.session = issued.body.token;
  chat.forwardedProps = { assistantSession: chat.session, runToken: chat.session, store: task.store };
  chat.context = [{ description: "Where the person is in the dashboard: the store, who they are and today's date in their time zone.", value: JSON.stringify({ store: { code: task.store, name: storefront.name }, person: { role: 'owner' }, today: today() }) }];
  return chat;
}

async function endRuns(task, chat, run) {
  for (const runId of run.runs) {
    await graph(
      'mutation($run: String, $summary: String, $outcome: String!) { endStudioRun(run: $run, summary: $summary, outcome: $outcome) { version { number } } }',
      { run: runId, summary: run.text.split('\n')[0]?.slice(0, 200) || null, outcome: run.finished ? 'finished' : run.error ? 'failed' : 'stopped' },
      { store: task.store, actor: { kind: 'assistant', name: 'Assistant', runId, chatId: chat.conversation } },
    ).catch(() => undefined);
  }
}

const runSummary = run => ({
  finished: run.finished,
  error: run.error,
  steps: run.steps,
  tools: run.tools,
  approvals: run.approvals,
  questions: run.questions,
  // Where the agent's time went: running tools (tool call end to result) and everything else (the model).
  timing: { wallMs: run.wallMs, toolMs: run.toolMs, modelMs: run.wallMs - run.toolMs, slowestSteps: [...run.stepTimes].sort((a, b) => b.ms - a.ms).slice(0, 8) },
  summary: run.text.slice(0, 400),
});

async function runStoreTask(task, chat, started) {
  const since = new Date(started).toISOString();
  const run = await converse(chat, task.brief);
  chat.questions = run.questions;
  const assertions = [];
  for (const item of task.assertions) {
    const outcome = await checkStore(chat, item, run.text, since).catch(error => ({ ok: false, detail: String(error) }));
    assertions.push({ kind: item.kind, label: item.label, ...outcome });
  }
  await teardown(chat, task, since);
  return {
    id: task.id,
    kind: 'store',
    storeType: task.storeType,
    success: run.finished && !run.error && assertions.every(item => item.ok),
    run: runSummary(run),
    timeMs: Date.now() - started,
    usage: run.usage,
    costUsd: cost(run.usage),
    assertions,
    rubric: null,
  };
}

async function runDesignTask(task, chat, browser, started) {
  const design = (await graph('mutation($name: String!, $brand: StudioBrandInput) { createStudioDesign(name: $name, brand: $brand) { id } }', { name: `Bench ${task.id}`, brand: task.brand ?? null }, { store: task.store, actor: benchmark })).createStudioDesign;
  const setup = { ...benchmark, runId: `bench-setup-${design.id}` };
  for (const command of task.setup ?? []) await graph('mutation($design: String!, $command: String!) { runStudioCommand(design: $design, command: $command) { exitCode } }', { design: design.id, command }, { store: task.store, actor: setup });
  if (task.setup?.length) await graph('mutation { endStudioRun(summary: "Benchmark setup", outcome: "finished") { version { number } } }', {}, { store: task.store, actor: setup });
  const setupTree = await filesOf(task.store, design.id);
  const first = await fetch(`${commerce}/api/agent/mcp/merchant`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${chat.session}` },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'run_mutation',
        arguments: { document: 'mutation($design: String!) { runStudioCommand(design: $design, command: "studio status") { exitCode } }', variables: { design: design.id }, description: 'studio status' },
        _meta: { 'endofszn/assistantSession': chat.session },
      },
    }),
  }).then(response => response.json());
  const approval = first.result?.structuredContent?.kaboo_approval;
  if (approval) await commerceInternal(`/internal/approvals/${encodeURIComponent(approval.request)}/decision`, { owner: chat.ownerKey, conversation: chat.conversation, decision: 'approved', scope: 'thread' });
  chat.context = [
    { description: 'Where the person is in the Storefront studio: the design this chat builds (its id, for GraphQL) and the store.', value: JSON.stringify({ design: { id: design.id, name: `Bench ${task.id}` }, store: { code: task.store }, person: { role: 'owner' }, today: today() }) },
  ];
  chat.forwardedProps = { ...chat.forwardedProps, design: design.id };
  const run = await converse(chat, task.brief);
  await endRuns(task, chat, run);
  const finalTree = await filesOf(task.store, design.id);
  const before = Object.fromEntries(setupTree.files.map(file => [file.path, file.hash]));
  const changedFiles = finalTree.files.filter(file => before[file.path] !== file.hash).map(file => file.path);
  const checks = await graph('mutation($design: String!) { runStudioDesignCheck(design: $design) }', { design: design.id }, { store: task.store, actor: benchmark })
    .then(data => data.runStudioDesignCheck)
    .catch(error => ({ status: 'failed', summary: String(error) }));
  const link = (await graph('query($design: String!) { studioDesignPreview(design: $design) { url } }', { design: design.id }, { store: task.store, actor: benchmark })).studioDesignPreview;
  const base = link.url.replace(/\/$/, '');
  const product = await fetch(`${commerce}/shop-api`, { method: 'POST', headers: { 'content-type': 'application/json', 'vendure-token': chat.storeToken }, body: JSON.stringify({ query: '{ products(options: { take: 1 }) { items { slug } } }' }) })
    .then(response => response.json())
    .then(body => body.data?.products?.items?.[0]?.slug ?? 'missing');
  const fill = value => value.replace('{product}', product);
  const assertions = [];
  for (const item of task.assertions) assertions.push({ ...item, path: item.path ? fill(item.path) : undefined, ...(await assert(browser, base, { ...item, path: item.path ? fill(item.path) : undefined }, { changedFiles })) });
  const pages = (task.pages ?? ['/']).map(fill);
  const shots = await screenshots(browser, base, pages);
  await mkdir(path.join(here, 'results', stamp, task.id), { recursive: true });
  for (const shot of shots) await writeFile(path.join(here, 'results', stamp, task.id, `${shot.path === '/' ? 'home' : shot.path.replace(/^\//, '').replace(/[^a-z0-9]+/gi, '-')}-${shot.device}.jpg`), shot.jpeg);
  const recording = { task: task.id, store: task.store, brand: task.brand ?? null, setup: task.setup ?? [], commands: run.commands };
  await writeFile(path.join(here, 'results', stamp, task.id, 'session.json'), JSON.stringify(recording, null, 2));
  if (options['save-sessions'] && recording.commands.length) {
    await mkdir(path.join(here, 'sessions'), { recursive: true });
    await writeFile(path.join(here, 'sessions', `${task.id}.json`), JSON.stringify(recording, null, 2));
  }
  const graded = options['no-rubric'] ? null : await rubric(config.visionModel, task, chat.storefront, shots).catch(error => ({ error: String(error), mean: null }));
  await graph('mutation($id: String!) { archiveStudioDesign(id: $id) { status } }', { id: design.id }, { store: task.store, actor: benchmark }).catch(() => undefined);
  return {
    id: task.id,
    kind: 'design',
    storeType: task.storeType,
    design: design.id,
    success: run.finished && !run.error && checks.status === 'passed' && assertions.every(item => item.ok),
    run: runSummary(run),
    timeMs: Date.now() - started,
    usage: run.usage,
    costUsd: cost(run.usage),
    changedFiles,
    checks: { status: checks.status, summary: checks.summary },
    assertions: assertions.map(({ kind, path: page, ok, detail }) => ({ kind, path: page, ok, detail })),
    rubric: graded,
  };
}

// The computer agent's designs are git repositories in the Admin API (createArtifact, change requests, versions).
async function designApi(chat, query, variables = {}) {
  const response = await fetch(`${commerce}/admin-api`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${chat.ownerToken}`, 'vendure-token': chat.storeToken },
    body: JSON.stringify({ query, variables }),
  });
  const body = await response.json();
  if (body.errors?.length) throw new Error(body.errors[0].message);
  return body.data;
}

/** Runs a task's setup commands (GNU tools, as in a sandbox) on the design's files and saves what changed as an open change request. */
async function setUpDesign(chat, design, commands) {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { execFileSync } = await import('node:child_process');
  const os = await import('node:os');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'bench-design-'));
  try {
    const { artifact } = await designApi(chat, 'query($id: String!) { artifact(id: $id) { files { path } } }', { id: design });
    const before = {};
    for (const { path: file } of artifact.files) {
      const text = (await designApi(chat, 'query($id: String!, $p: String!) { artifact(id: $id) { file(path: $p) } }', { id: design, p: file })).artifact.file;
      if (text === null) continue;
      before[file] = text;
      await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
      await writeFile(path.join(dir, file), text);
    }
    for (const command of commands) execFileSync('docker', ['run', '--rm', '-v', `${dir}:/w`, '-w', '/w', 'node:24-bookworm-slim', 'sh', '-c', command]);
    const files = [];
    for (const [file, text] of Object.entries(before)) {
      const after = await readFile(path.join(dir, file), 'utf8');
      if (after !== text) files.push({ path: file, content: after });
    }
    if (!files.length) return null;
    return (await designApi(chat, 'mutation($id: String!, $files: [ArtifactFileInput!]!) { saveArtifactFiles(artifactId: $id, message: "My last edit", files: $files) { number branch } }', { id: design, files })).saveArtifactFiles;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function runDesignTaskOnComputer(task, chat, browser, started) {
  const design = (await designApi(chat, 'mutation($name: String!) { createArtifact(name: $name) { id } }', { name: `Bench ${task.id}` })).createArtifact;
  const setup = task.setup?.length ? await setUpDesign(chat, design.id, task.setup) : null;
  chat.context = [
    {
      description: 'Where the person is in the dashboard: the storefront design they have open (its id), the store and the date.',
      value: JSON.stringify({ design: { id: design.id, name: `Bench ${task.id}`, ...(setup ? { openChangeRequest: setup } : {}) }, store: { code: task.store }, person: { role: 'owner' }, today: today() }),
    },
  ];
  const run = await converse(chat, task.brief);
  // What the agent left: its merged version, or else its latest change request.
  const state = (await designApi(chat, 'query($id: String!) { artifact(id: $id) { versions { number commit previewUrl checks(tier: "merge") { status } } changeRequests(status: "open") { number head updatedAt previewUrl checks { status } } } }', { id: design.id })).artifact;
  const latestVersion = state.versions[0];
  const latestCr = [...state.changeRequests].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const graded = latestVersion.number > 1 || !latestCr ? { revision: `v${latestVersion.number}`, checks: latestVersion.checks } : { revision: `cr/${latestCr.number}`, checks: latestCr.checks };
  const changedFiles = (await designApi(chat, 'query($id: String!, $to: String!) { artifact(id: $id) { diff(from: "v1", to: $to) { path } } }', { id: design.id, to: graded.revision })).artifact.diff.map(file => file.path);
  let previewUrl = null;
  for (let attempt = 0; attempt < 80 && !previewUrl; attempt++) {
    const now = (await designApi(chat, 'query($id: String!) { artifact(id: $id) { versions { number previewUrl } changeRequests { number previewUrl } } }', { id: design.id })).artifact;
    previewUrl = graded.revision.startsWith('v') ? now.versions.find(item => `v${item.number}` === graded.revision)?.previewUrl : now.changeRequests.find(item => `cr/${item.number}` === graded.revision)?.previewUrl;
    if (!previewUrl) await new Promise(resolve => setTimeout(resolve, 3000));
  }
  const checks = graded.checks.length && graded.checks.every(item => item.status === 'passed') ? { status: 'passed', summary: `${graded.revision}: type check and build passed` } : { status: 'failed', summary: `${graded.revision}: ${JSON.stringify(graded.checks)}` };
  const base = (previewUrl ?? `${commerce}/no-preview`).replace(/\/$/, '');
  const product = await fetch(`${commerce}/shop-api`, { method: 'POST', headers: { 'content-type': 'application/json', 'vendure-token': chat.storeToken }, body: JSON.stringify({ query: '{ products(options: { take: 1 }) { items { slug } } }' }) })
    .then(response => response.json())
    .then(body => body.data?.products?.items?.[0]?.slug ?? 'missing');
  const fill = value => value.replace('{product}', product);
  const assertions = [];
  for (const item of task.assertions) assertions.push({ ...item, path: item.path ? fill(item.path) : undefined, ...(await assert(browser, base, { ...item, path: item.path ? fill(item.path) : undefined }, { changedFiles })) });
  const shots = previewUrl ? await screenshots(browser, base, (task.pages ?? ['/']).map(fill)) : [];
  await mkdir(path.join(here, 'results', stamp, task.id), { recursive: true });
  for (const shot of shots) await writeFile(path.join(here, 'results', stamp, task.id, `${shot.path === '/' ? 'home' : shot.path.replace(/^\//, '').replace(/[^a-z0-9]+/gi, '-')}-${shot.device}.jpg`), shot.jpeg);
  const rubricScore = options['no-rubric'] || !shots.length ? null : await rubric(config.visionModel, task, chat.storefront, shots).catch(error => ({ error: String(error), mean: null }));
  return {
    id: task.id,
    kind: 'design',
    storeType: task.storeType,
    design: design.id,
    graded: graded.revision,
    success: run.finished && !run.error && checks.status === 'passed' && assertions.every(item => item.ok),
    run: runSummary(run),
    timeMs: Date.now() - started,
    usage: run.usage,
    costUsd: cost(run.usage),
    changedFiles,
    checks,
    assertions: assertions.map(({ kind, path: page, ok, detail }) => ({ kind, path: page, ok, detail })),
    rubric: rubricScore,
  };
}

async function runTask(task, browser) {
  const started = Date.now();
  const chat = await openChat(task);
  if (!chat) return { id: task.id, skipped: `the ${task.store} store isn't seeded here` };
  const result =
    task.kind === 'store' ? await runStoreTask(task, chat, started) : agent === 'computer' ? await runDesignTaskOnComputer(task, chat, browser, started) : await runDesignTask(task, chat, browser, started);
  return { ...result, heldOut: Boolean(task.heldOut) };
}

function summarize(results) {
  const ran = results.filter(result => !result.skipped);
  const rubricMeans = ran.map(result => result.rubric?.mean).filter(value => typeof value === 'number');
  const total = values => values.reduce((sum, value) => sum + value, 0);
  return {
    tasks: ran.length,
    skipped: results.length - ran.length,
    successRate: ran.length ? total(ran.map(result => (result.success ? 1 : 0))) / ran.length : 0,
    rubric: rubricMeans.length ? total(rubricMeans) / rubricMeans.length : null,
    steps: ran.length ? total(ran.map(result => result.run.steps)) / ran.length : 0,
    minutes: ran.length ? total(ran.map(result => result.timeMs)) / ran.length / 60_000 : 0,
    costUsd: Math.round(total(ran.map(result => result.costUsd ?? 0)) * 1000) / 1000,
  };
}

async function load(folder, heldOut) {
  const dir = path.join(here, folder);
  const files = (await readdir(dir).catch(() => [])).filter(file => file.endsWith('.json')).sort();
  return Promise.all(files.map(async file => ({ ...JSON.parse(await readFile(path.join(dir, file), 'utf8')), heldOut })));
}

const wanted = options.tasks ? new Set(options.tasks.split(',')) : null;
const sets = options['held-out'] ? [await load('tasks/held-out', true)] : options.all ? [await load('tasks', false), await load('tasks/held-out', true)] : [await load('tasks', false)];
const tasks = sets.flat().filter(task => !wanted || wanted.has(task.id));
const browser = await chromium.launch();
const results = [];
try {
  for (const task of tasks) {
    process.stderr.write(`→ ${task.id}${task.heldOut ? ' (held out)' : ''}\n`);
    const result = await runTask(task, browser).catch(error => ({ id: task.id, heldOut: Boolean(task.heldOut), success: false, error: String(error), run: { steps: 0 }, timeMs: 0 }));
    results.push(result);
    process.stderr.write(`  ${result.skipped ? `skipped: ${result.skipped}` : `${result.success ? 'passed' : 'failed'} in ${Math.round((result.timeMs ?? 0) / 1000)} s, ${result.run?.steps ?? 0} steps${result.costUsd ? `, $${result.costUsd}` : ''}${result.error ? `: ${result.error}` : ''}`}\n`);
  }
} finally {
  await browser.close();
}
const tuned = results.filter(result => !result.heldOut);
const heldOut = results.filter(result => result.heldOut);
const summary = summarize(tuned.length ? tuned : results);
const heldOutSummary = heldOut.length && tuned.length ? summarize(heldOut) : null;
const report = { ranAt: new Date().toISOString(), agent, model, summary, heldOut: heldOutSummary, results };
await mkdir(path.join(here, 'results', stamp), { recursive: true });
await writeFile(path.join(here, 'results', stamp, 'results.json'), JSON.stringify(report, null, 2));
const baselinePath = path.join(here, 'baseline.json');
const baseline = await readFile(baselinePath, 'utf8').then(JSON.parse, () => null);
let regression = null;
if (baseline && agent === 'tools' && !options['save-baseline'] && !options['held-out'] && !wanted) {
  const drops = [];
  if (baseline.summary.successRate - summary.successRate > config.noise.successRate) drops.push(`success rate ${baseline.summary.successRate.toFixed(2)} → ${summary.successRate.toFixed(2)}`);
  if (baseline.summary.rubric !== null && summary.rubric !== null && baseline.summary.rubric - summary.rubric > config.noise.rubric) drops.push(`design rubric ${baseline.summary.rubric.toFixed(2)} → ${summary.rubric.toFixed(2)}`);
  regression = drops.length ? drops : null;
}
if (options['save-baseline']) {
  await writeFile(baselinePath, JSON.stringify({ savedAt: report.ranAt, model, summary, heldOut: heldOutSummary, tasks: results.map(result => ({ id: result.id, heldOut: result.heldOut, success: result.success, rubric: result.rubric?.mean ?? null })) }, null, 2));
}
process.stdout.write(`${JSON.stringify({ agent, model, summary, heldOut: heldOutSummary, regression, results: path.relative(process.cwd(), path.join(here, 'results', stamp)) }, null, 2)}\n`);
if (regression) process.exitCode = 1;
