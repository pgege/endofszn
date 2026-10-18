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
const merchant = process.env.MERCHANT_URL ?? 'http://localhost:8102/invocations';
const key = process.env.COMMERCE_INTERNAL_KEY;
const options = Object.fromEntries(
  process.argv.slice(2).map(arg => {
    const [name, ...value] = arg.replace(/^--/, '').split('=');
    return [name, value.length ? value.join('=') : 'true'];
  }),
);
const config = JSON.parse(await readFile(path.join(here, 'config.json'), 'utf8'));
const stamp = new Date().toISOString().replace(/[:.]/g, '-');

if (!key) throw new Error('COMMERCE_INTERNAL_KEY is required');

const graph = studioGraph({ base: studio, key });
const benchmark = { kind: 'platform', name: 'Benchmark' };
const filesOf = async (store, design) => (await graph('query($design: String!) { studioDesignFiles(design: $design) { files { path hash } } }', { design }, { store, actor: benchmark })).studioDesignFiles;

async function commerceInternal(route, body) {
  const response = await fetch(`${commerce}${route}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-internal-key': key }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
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
  const result = { finished: false, error: null, steps: 0, tools: {}, text: '', usage: null, interrupted: false, commands: [] };
  const texts = new Map();
  let last = '';
  const activity = {};
  const calls = new Map();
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
      } else if (event.type === 'TOOL_CALL_ARGS' && calls.has(event.toolCallId)) {
        calls.get(event.toolCallId).args += event.delta;
      } else if (event.type === 'TOOL_CALL_END' && calls.has(event.toolCallId)) {
        const call = calls.get(event.toolCallId);
        if (call.name.endsWith('run_mutation')) {
          try {
            const command = JSON.parse(call.args).variables?.command;
            if (typeof command === 'string') result.commands.push({ at: call.at, command });
          } catch {}
        }
      } else if (event.type === 'TEXT_MESSAGE_CONTENT') {
        last = event.messageId;
        texts.set(last, (texts.get(last) ?? '') + event.delta);
      } else if (event.type === 'ACTIVITY_SNAPSHOT' && event.activityType === 'kaboo.activity') {
        Object.keys(activity).forEach(name => delete activity[name]);
        Object.assign(activity, structuredClone(event.content));
      } else if (event.type === 'ACTIVITY_DELTA' && event.activityType === 'kaboo.activity') {
        applyPatch(activity, event.patch ?? []);
      } else if (event.type === 'RUN_FINISHED') {
        result.finished = true;
        result.interrupted = Boolean(event.outcome === 'interrupt' || event.result?.interrupt || event.interrupt);
      } else if (event.type === 'RUN_ERROR') {
        result.error = event.message ?? 'the run failed';
      }
    }
  }
  result.text = texts.get(last) ?? '';
  result.usage = activity.usageByRun?.[input.runId] ?? null;
  return result;
}

function cost(model, usage) {
  const prices = config.pricesPerMillionTokens[model];
  if (!prices || !usage) return null;
  const amount = ((usage.inputTokens ?? 0) * prices.input + (usage.outputTokens ?? 0) * prices.output + (usage.cacheReadInputTokens ?? 0) * prices.cacheRead + (usage.cacheWriteInputTokens ?? 0) * prices.cacheWrite) / 1_000_000;
  return Math.round(amount * 1000) / 1000;
}

async function runTask(task, browser) {
  const started = Date.now();
  const storefront = await fetch(`${commerce}/api/commerce/storefront?store=${task.store}`).then(response => (response.ok ? response.json() : null));
  if (!storefront) return { id: task.id, skipped: `the ${task.store} store isn't seeded here` };
  const owner = await signInWithTestIssuer({ api: 'admin-api', email: `admin@${task.store}.test` });
  const me = await fetch(`${commerce}/admin-api`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${owner.token}`, 'vendure-token': storefront.token }, body: JSON.stringify({ query: '{ activeAdministrator { id } }' }) }).then(response => response.json());
  const ownerKey = `admin:${me.data.activeAdministrator.id}`;
  const design = (await graph('mutation($name: String!, $brand: StudioBrandInput) { createStudioDesign(name: $name, brand: $brand) { id } }', { name: `Bench ${task.id}`, brand: task.brand ?? null }, { store: task.store, actor: benchmark })).createStudioDesign;
  const setup = { ...benchmark, runId: `bench-setup-${design.id}` };
  for (const command of task.setup ?? []) await graph('mutation($design: String!, $command: String!) { runStudioCommand(design: $design, command: $command) { exitCode } }', { design: design.id, command }, { store: task.store, actor: setup });
  if (task.setup?.length) await graph('mutation { endStudioRun(summary: "Benchmark setup", outcome: "finished") { version { number } } }', {}, { store: task.store, actor: setup });
  const setupTree = await filesOf(task.store, design.id);
  const conversation = `${ownerKey}:bench-${task.id}-${Date.now()}`;
  const issued = await commerceInternal('/internal/assistant-sessions', { session: owner.token, actor: 'merchant-assistant', conversation, store: storefront.token });
  if (issued.status !== 200) throw new Error(`No assistant session: ${JSON.stringify(issued.body)}`);
  const session = issued.body.token;
  const first = await fetch(`${commerce}/api/agent/mcp/merchant`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${session}` },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'run_mutation',
        arguments: { document: 'mutation($design: String!) { runStudioCommand(design: $design, command: "studio status") { exitCode } }', variables: { design: design.id }, description: 'studio status' },
        _meta: { 'endofszn/assistantSession': session },
      },
    }),
  }).then(response => response.json());
  const approval = first.result?.structuredContent?.kaboo_approval;
  if (approval) await commerceInternal(`/internal/approvals/${encodeURIComponent(approval.request)}/decision`, { owner: ownerKey, conversation, decision: 'approved', scope: 'thread' });
  const runId = randomUUID();
  const run = await runAssistant(
    {
      threadId: conversation,
      runId,
      state: {},
      messages: [{ id: randomUUID(), role: 'user', content: task.brief }],
      tools: [],
      context: [{ description: 'Where the person is in the Storefront studio: the design this chat builds (its id, for GraphQL) and the store.', value: JSON.stringify({ design: { id: design.id, name: `Bench ${task.id}` }, store: { code: task.store } }) }],
      forwardedProps: { assistantSession: session, runToken: session, store: task.store, design: design.id },
    },
    config.timeoutMinutes * 60_000,
  ).catch(error => ({ finished: false, error: String(error), steps: 0, tools: {}, text: '', usage: null }));
  await graph(
    'mutation($summary: String, $outcome: String!) { endStudioRun(summary: $summary, outcome: $outcome) { version { number } } }',
    { summary: run.text.split('\n')[0]?.slice(0, 200) || null, outcome: run.finished ? 'finished' : run.error ? 'failed' : 'stopped' },
    { store: task.store, actor: { kind: 'assistant', name: 'Assistant', runId, chatId: conversation } },
  );
  const finalTree = await filesOf(task.store, design.id);
  const before = Object.fromEntries(setupTree.files.map(file => [file.path, file.hash]));
  const changedFiles = finalTree.files.filter(file => before[file.path] !== file.hash).map(file => file.path);
  const checks = await graph('mutation($design: String!) { runStudioDesignCheck(design: $design) }', { design: design.id }, { store: task.store, actor: benchmark })
    .then(data => data.runStudioDesignCheck)
    .catch(error => ({ status: 'failed', summary: String(error) }));
  const link = (await graph('query($design: String!) { studioDesignPreview(design: $design) { url } }', { design: design.id }, { store: task.store, actor: benchmark })).studioDesignPreview;
  const base = link.url.replace(/\/$/, '');
  const product = await fetch(`${commerce}/shop-api`, { method: 'POST', headers: { 'content-type': 'application/json', 'vendure-token': storefront.token }, body: JSON.stringify({ query: '{ products(options: { take: 1 }) { items { slug } } }' }) })
    .then(response => response.json())
    .then(body => body.data?.products?.items?.[0]?.slug ?? 'missing');
  const fill = value => value.replace('{product}', product);
  const assertions = [];
  for (const item of task.assertions) assertions.push({ ...item, path: item.path ? fill(item.path) : undefined, ...(await assert(browser, base, { ...item, path: item.path ? fill(item.path) : undefined }, { changedFiles })) });
  const pages = (task.pages ?? ['/']).map(fill);
  const shots = await screenshots(browser, base, pages);
  await mkdir(path.join(here, 'results', stamp, task.id), { recursive: true });
  for (const shot of shots) await writeFile(path.join(here, 'results', stamp, task.id, `${shot.path === '/' ? 'home' : shot.path.replace(/^\//, '').replace(/[^a-z0-9]+/gi, '-')}-${shot.device}.jpg`), shot.jpeg);
  const recording = { task: task.id, store: task.store, brand: task.brand ?? null, setup: task.setup ?? [], commands: run.commands ?? [] };
  await writeFile(path.join(here, 'results', stamp, task.id, 'session.json'), JSON.stringify(recording, null, 2));
  if (options['save-sessions'] && recording.commands.length) {
    await mkdir(path.join(here, 'sessions'), { recursive: true });
    await writeFile(path.join(here, 'sessions', `${task.id}.json`), JSON.stringify(recording, null, 2));
  }
  const graded = options['no-rubric'] ? null : await rubric(config.visionModel, task, storefront, shots).catch(error => ({ error: String(error), mean: null }));
  const passed = run.finished && !run.error && checks.status === 'passed' && assertions.every(item => item.ok);
  return {
    id: task.id,
    storeType: task.storeType,
    design: design.id,
    success: passed,
    run: { finished: run.finished, error: run.error, interrupted: run.interrupted ?? false, steps: run.steps, tools: run.tools, summary: run.text.slice(0, 400) },
    timeMs: Date.now() - started,
    usage: run.usage,
    costUsd: cost(config.model, run.usage),
    changedFiles,
    checks: { status: checks.status, summary: checks.summary },
    assertions: assertions.map(({ kind, path: page, ok, detail }) => ({ kind, path: page, ok, detail })),
    rubric: graded,
  };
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
    costUsd: total(ran.map(result => result.costUsd ?? 0)),
  };
}

const files = (await readdir(path.join(here, 'tasks'))).filter(file => file.endsWith('.json')).sort();
const wanted = options.tasks ? new Set(options.tasks.split(',')) : null;
const tasks = (await Promise.all(files.map(async file => JSON.parse(await readFile(path.join(here, 'tasks', file), 'utf8'))))).filter(task => !wanted || wanted.has(task.id));
const browser = await chromium.launch();
const results = [];
try {
  for (const task of tasks) {
    process.stderr.write(`→ ${task.id}\n`);
    const result = await runTask(task, browser).catch(error => ({ id: task.id, success: false, error: String(error), run: { steps: 0 }, timeMs: 0 }));
    results.push(result);
    process.stderr.write(`  ${result.skipped ? `skipped: ${result.skipped}` : `${result.success ? 'passed' : 'failed'} in ${Math.round((result.timeMs ?? 0) / 1000)} s, ${result.run?.steps ?? 0} steps${result.costUsd ? `, $${result.costUsd}` : ''}`}\n`);
  }
} finally {
  await browser.close();
}
const summary = summarize(results);
const report = { ranAt: new Date().toISOString(), model: config.model, summary, results };
await mkdir(path.join(here, 'results', stamp), { recursive: true });
await writeFile(path.join(here, 'results', stamp, 'results.json'), JSON.stringify(report, null, 2));
const baselinePath = path.join(here, 'baseline.json');
const baseline = await readFile(baselinePath, 'utf8').then(JSON.parse, () => null);
let regression = null;
if (baseline && !options['save-baseline']) {
  const drops = [];
  if (baseline.summary.successRate - summary.successRate > config.noise.successRate) drops.push(`success rate ${baseline.summary.successRate.toFixed(2)} → ${summary.successRate.toFixed(2)}`);
  if (baseline.summary.rubric !== null && summary.rubric !== null && baseline.summary.rubric - summary.rubric > config.noise.rubric) drops.push(`design rubric ${baseline.summary.rubric.toFixed(2)} → ${summary.rubric.toFixed(2)}`);
  regression = drops.length ? drops : null;
}
if (options['save-baseline']) await writeFile(baselinePath, JSON.stringify({ savedAt: report.ranAt, model: config.model, summary, tasks: results.map(result => ({ id: result.id, success: result.success, rubric: result.rubric?.mean ?? null })) }, null, 2));
process.stdout.write(`${JSON.stringify({ summary, regression, results: path.relative(process.cwd(), path.join(here, 'results', stamp)) }, null, 2)}\n`);
if (regression) process.exitCode = 1;
