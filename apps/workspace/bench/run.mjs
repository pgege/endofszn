import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { chromium } from 'playwright-core';
import { signInWithTestIssuer } from '../../../scripts/test-issuer.mjs';
import { assert, rubric, screenshots } from './grade.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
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
// The merchant agent (apps/agent/merchant.yaml): it works in its computer (sandbox_run) and asks with ask_user.
const merchant = process.env.MERCHANT_URL ?? 'http://localhost:8102/invocations';
const model = process.env.BENCH_MODEL ?? config.model;
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const MAX_LEGS = 8;
/** Turns the assistant takes by itself after background results, per message from the person (the api's limit). */
const AUTOMATIC_TURNS = 3;
const database = new pg.Pool({ connectionString: process.env.WORKSPACE_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5434/endofszn', max: 2 });

if (!key) throw new Error('COMMERCE_INTERNAL_KEY is required');

/**
 * The benchmark talks to the agent directly, so it does what the panel's runtime (kaboo-runtime) does with background
 * results: once the chat's tasks have ended, it takes the results waiting in the chat's inbox and starts the next turn
 * with them, worded like kaboo-runtime's `eventsMessage`. The wait is the harness's, standing in for the person.
 */
async function waitingResults(chat) {
  const deadline = Date.now() + config.timeoutMinutes * 60_000;
  for (;;) {
    const running = await backgroundTasks(chat);
    if (!running.length || Date.now() > deadline) break;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  const { rows } = await database.query(
    `UPDATE kaboo_thread_inbox SET status = 'delivered', settled_at = now() WHERE thread_id = $1 AND status IN ('pending', 'held') RETURNING event, seq`,
    [chat.conversation],
  );
  return rows.sort((a, b) => Number(a.seq) - Number(b.seq)).map(row => row.event);
}

async function backgroundTasks(chat) {
  const response = await fetch(`${workspace}/internal/workspace/tasks?chat=${encodeURIComponent(`${chat.store}:${chat.conversation}`)}&running=1`, { headers: { 'x-internal-key': key } });
  return response.ok ? (await response.json()).tasks : [];
}

const resultsMessage = events =>
  `Background results (from the system, not from the person):\n${events.map(event => `- ${event.title}${event.body ? `\n  ${event.body.replace(/\n/g, '\n  ')}` : ''}`).join('\n')}`;

/**
 * What the api adds to every turn: the tasks still running in the chat's computer. Earlier files aren't listed; the
 * assistant finds them in ~/files/index.md, as in production.
 */
async function withRunningTasks(chat, context) {
  const running = await backgroundTasks(chat);
  return [
    ...context,
    {
      description: 'Background tasks still running in your computer (each result starts a turn of yours when it ends; never wait for one)',
      value: running.length ? running.map(task => `task ${task.number}: ${task.label} (since ${task.startedAt})`).join('\n') : 'none',
    },
  ];
}

/**
 * Files a task says the person attached earlier in the chat (`files`: name, content, the message they came with),
 * uploaded the way the panel uploads them and tied to that earlier message, as if sent several turns ago.
 */
async function seedFiles(chat, task) {
  for (const [index, seed] of (task.files ?? []).entries()) {
    const bytes = Buffer.from(seed.content);
    const started = await adminApi(
      chat,
      'mutation($conversation: String!, $name: String!, $size: Int!) { startAssistantFileUpload(conversation: $conversation, name: $name, size: $size) { file { id } partSize parts { number url } } }',
      { conversation: chat.conversation, name: seed.name, size: bytes.length },
    );
    const { file, partSize, parts } = started.startAssistantFileUpload;
    const uploaded = [];
    for (const part of parts) {
      const body = bytes.subarray((part.number - 1) * partSize, part.number * partSize);
      // Locally the upload address is commerce's own signed route, relative to it; on AWS a presigned S3 address.
      const response = await fetch(new URL(part.url, commerce), { method: 'PUT', body });
      if (!response.ok) throw new Error(`Uploading ${seed.name} failed: ${response.status}`);
      uploaded.push({ number: part.number, etag: response.headers.get('etag') ?? '' });
    }
    await adminApi(chat, 'mutation($id: ID!, $parts: [AssistantFileUploadedPart!]!) { completeAssistantFileUpload(id: $id, parts: $parts) { id } }', { id: file.id, parts: uploaded });
    await commerceInternal('/internal/assistant-chats/files', { conversation: chat.conversation, message: { id: `earlier-${index}`, text: seed.message, files: [String(file.id)] } });
  }
}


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
  const result = { finished: false, error: null, steps: 0, tools: {}, text: '', usage: null, commands: [], interrupts: [], questions: 0, state: null, messages: null, memoryChanges: [], toolMs: 0, wallMs: 0, stepTimes: [] };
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
        try {
          const command = JSON.parse(call.args).command;
          if (typeof command === 'string') result.commands.push({ at: call.at, command });
        } catch {}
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
      } else if (event.type === 'CUSTOM' && event.name === 'kaboo.memory') {
        // The agent's memory changes, which the bench keeps as a host would (kaboo-workflows 0.39).
        result.memoryChanges.push(...(event.value?.changes ?? []));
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

/**
 * Apply the agent's memory changes as kaboo-runtime does: an append adds messages (and the ids taken in), a replace
 * swaps the whole memory; interrupt and agent state go with either when the change carries them.
 */
function applyMemory(memory, changes) {
  for (const change of changes) {
    let entry = memory.find(item => item.agentKey === change.agentKey);
    if (!entry) {
      entry = { agentKey: change.agentKey, version: 0, messages: [], interruptState: null, agentState: null, consumedMessageIds: [] };
      memory.push(entry);
    }
    if (change.kind === 'replace') {
      Object.assign(entry, change.memory);
      memory.replaced = (memory.replaced ?? 0) + 1;
    } else {
      entry.messages.push(...(change.messages ?? []));
      entry.consumedMessageIds = [...new Set([...entry.consumedMessageIds, ...(change.consumedMessageIds ?? [])])];
      if ('interruptState' in change) entry.interruptState = change.interruptState;
      if ('agentState' in change) entry.agentState = change.agentState;
    }
    entry.version++;
  }
}

async function converse(chat, brief) {
  const total = { finished: false, error: null, steps: 0, tools: {}, text: '', usage: null, commands: [], runs: [], approvals: 0, questions: 0, toolMs: 0, wallMs: 0, stepTimes: [] };
  const deadline = Date.now() + config.timeoutMinutes * 60_000;
  // Every agent's memory of this chat, handed to each run as the host does (kaboo-runtime's kaboo_memory); it lasts
  // across the chat's turns.
  const memory = (chat.memory ??= []);
  let input = { threadId: chat.conversation, runId: randomUUID(), state: {}, messages: [{ id: randomUUID(), role: 'user', content: brief }], tools: [], context: await withRunningTasks(chat, chat.context), forwardedProps: chat.forwardedProps };
  let automaticTurns = 0;
  total.automaticTurns = 0;
  for (let leg = 0; leg < MAX_LEGS + AUTOMATIC_TURNS; leg++) {
    input = { ...input, state: { ...input.state, kaboo_memory: structuredClone(memory) } };
    const run = await runAssistant(input, Math.max(deadline - Date.now(), 1000)).catch(error => ({ finished: false, error: String(error), steps: 0, tools: {}, text: '', usage: null, commands: [], interrupts: [], state: null, messages: null, memoryChanges: [] }));
    applyMemory(memory, run.memoryChanges ?? []);
    if (run.state) delete run.state.kaboo_memory;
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
    if (run.error) break;
    if (!run.interrupts.length) {
      // The turn ended: background results start the next one by themselves, as in the panel.
      if (automaticTurns >= AUTOMATIC_TURNS) break;
      const results = await waitingResults(chat);
      if (!results.length) break;
      automaticTurns++;
      total.automaticTurns = automaticTurns;
      const messages = [...(run.messages ?? input.messages), { id: `event:${randomUUID()}`, role: 'user', content: resultsMessage(results) }];
      input = { ...input, runId: randomUUID(), state: run.state ?? input.state, messages, context: await withRunningTasks(chat, chat.context), resume: undefined };
      continue;
    }
    const resume = [];
    for (const interrupt of run.interrupts) {
      const metadata = interrupt.metadata ?? {};
      if (metadata.type === 'approval') {
        const scope = (metadata.scopes ?? []).includes('thread') ? 'thread' : 'once';
        if (typeof metadata.request === 'string') {
          // A whole command in the agent's computer: the workspace service keeps that approval.
          const response = await fetch(`${workspace}/internal/workspace/approvals/${encodeURIComponent(metadata.request)}/decision`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-internal-key': key },
            body: JSON.stringify({ conversation: chat.conversation, decision: 'approved', scope }),
          });
          if (!response.ok) throw new Error(`the workspace service refused the decision: ${response.status}`);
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
  // The last turn answered from its memory: it ran no command (so it looked nothing up again).
  if (assertion.kind === 'no-commands') return { ok: chat.lastCommands === 0, detail: chat.lastCommands ? `ran ${chat.lastCommands} commands` : undefined };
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
  const chat = { storefront, store: task.store, ownerToken: owner.token, storeToken: storefront.token, questions: 0 };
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

const runSummary = run => ({
  finished: run.finished,
  error: run.error,
  steps: run.steps,
  tools: run.tools,
  approvals: run.approvals,
  questions: run.questions,
  // Turns started by background results (a push's checks, a started command), as the panel would start them.
  automaticTurns: run.automaticTurns ?? 0,
  // Where the agent's time went: running tools (tool call end to result) and everything else (the model).
  timing: { wallMs: run.wallMs, toolMs: run.toolMs, modelMs: run.wallMs - run.toolMs, slowestSteps: [...run.stepTimes].sort((a, b) => b.ms - a.ms).slice(0, 8) },
  summary: run.text.slice(0, 400),
});

/** Adds a later turn's run to the chat's total so far (steps, tools, usage and time). */
function addRun(total, run) {
  if (!total) return run;
  for (const [name, count] of Object.entries(run.tools)) total.tools[name] = (total.tools[name] ?? 0) + count;
  return {
    ...run,
    steps: total.steps + run.steps,
    tools: total.tools,
    usage: addUsage(total.usage, run.usage),
    toolMs: total.toolMs + run.toolMs,
    wallMs: total.wallMs + run.wallMs,
    stepTimes: [...total.stepTimes, ...run.stepTimes],
    approvals: total.approvals + run.approvals,
    questions: total.questions + run.questions,
  };
}

async function runStoreTask(task, chat, started) {
  const since = new Date(started).toISOString();
  // A long chat: the earlier turns run first, in the same chat, and the last one (the brief) is graded.
  let earlier = null;
  for (const turn of task.turns ?? []) {
    const run = await converse(chat, turn);
    earlier = addRun(earlier, run);
    if (run.error) break;
  }
  const last = await converse(chat, task.brief);
  chat.lastCommands = last.commands.length;
  const run = addRun(earlier, last);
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
    // How big the assistant's memory grew (about four characters a token) and how often it was compacted.
    memory: {
      tokens: Math.round(JSON.stringify((chat.memory ?? []).map(entry => entry.messages)).length / 4),
      compactions: chat.memory?.replaced ?? 0,
    },
  };
}

// Designs are git repositories in the Admin API (createArtifact, change requests, versions).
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

async function runDesignTask(task, chat, browser, started) {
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
  // The open change requests as the person sees them (with whether each has work), for tasks about drafts.
  const drafts = (await adminApi(chat, 'query($a: String!) { designChangeRequests(artifactId: $a, status: "open") { number title changed } }', { a: design.id })).designChangeRequests ?? [];
  const assertions = [];
  for (const item of task.assertions) assertions.push({ ...item, path: item.path ? fill(item.path) : undefined, ...(await assert(browser, base, { ...item, path: item.path ? fill(item.path) : undefined }, { changedFiles, drafts })) });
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
  await seedFiles(chat, task);
  const result =
    task.kind === 'store' ? await runStoreTask(task, chat, started) : await runDesignTask(task, chat, browser, started);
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
// --long-chat: the long chats that fill the assistant's memory (run against a small window to compare compaction).
const sets = options['long-chat']
  ? [await load('tasks/long-chat', false)]
  : options['held-out']
    ? [await load('tasks/held-out', true)]
    : options.all
      ? [await load('tasks', false), await load('tasks/held-out', true)]
      : [await load('tasks', false)];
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
const report = { ranAt: new Date().toISOString(), model, summary, heldOut: heldOutSummary, results };
await mkdir(path.join(here, 'results', stamp), { recursive: true });
await writeFile(path.join(here, 'results', stamp, 'results.json'), JSON.stringify(report, null, 2));
const baselinePath = path.join(here, 'baseline.json');
const baseline = await readFile(baselinePath, 'utf8').then(JSON.parse, () => null);
let regression = null;
if (baseline && !options['save-baseline'] && !options['held-out'] && !options['long-chat'] && !wanted) {
  const drops = [];
  if (baseline.summary.successRate - summary.successRate > config.noise.successRate) drops.push(`success rate ${baseline.summary.successRate.toFixed(2)} → ${summary.successRate.toFixed(2)}`);
  if (baseline.summary.rubric !== null && summary.rubric !== null && baseline.summary.rubric - summary.rubric > config.noise.rubric) drops.push(`design rubric ${baseline.summary.rubric.toFixed(2)} → ${summary.rubric.toFixed(2)}`);
  regression = drops.length ? drops : null;
}
if (options['save-baseline']) {
  await writeFile(baselinePath, JSON.stringify({ savedAt: report.ranAt, model, summary, heldOut: heldOutSummary, tasks: results.map(result => ({ id: result.id, heldOut: result.heldOut, success: result.success, rubric: result.rubric?.mean ?? null })) }, null, 2));
}
process.stdout.write(`${JSON.stringify({ model, summary, heldOut: heldOutSummary, regression, results: path.relative(process.cwd(), path.join(here, 'results', stamp)) }, null, 2)}\n`);
await database.end();
if (regression) process.exitCode = 1;
