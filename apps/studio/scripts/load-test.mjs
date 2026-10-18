import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { studioGraph } from './studio-graph.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const options = Object.fromEntries(
  process.argv.slice(2).map(arg => {
    const [name, ...value] = arg.replace(/^--/, '').split('=');
    return [name, value.length ? value.join('=') : 'true'];
  }),
);
const studio = process.env.STUDIO_URL ?? 'http://localhost:3105';
const key = process.env.COMMERCE_INTERNAL_KEY;
const agents = Number(options.agents ?? 200);
const rampSeconds = Number(options.ramp ?? 120);
const speed = Number(options.speed ?? 1);
const maxGapMs = Number(options['max-gap'] ?? 60_000);
const skipBrowser = options['skip-browser'] === 'true';
const sessionsDir = path.resolve(here, '..', options.sessions ?? 'bench/sessions');
const BROWSER = /^studio\s+(screenshot|inspect|audit|compare|check|open|click|fill|select|press|hover|swipe|scroll|scroll-to|back|wait|eval|flow)\b/;

if (!key) throw new Error('COMMERCE_INTERNAL_KEY is required');

const sessions = await Promise.all(
  (await readdir(sessionsDir).catch(() => []))
    .filter(file => file.endsWith('.json'))
    .map(async file => JSON.parse(await readFile(path.join(sessionsDir, file), 'utf8'))),
);
if (!sessions.length) throw new Error(`No recorded sessions in ${sessionsDir}. Record some with: nx run studio:bench -- --save-sessions`);

const graph = studioGraph({ base: studio, key });
const platform = { kind: 'platform', name: 'Load test' };

async function terminal(store, design, agent, runId, command) {
  const response = await fetch(`${studio}/api/agent/studio/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'x-internal-key': key,
      'x-studio-store': store,
      'x-studio-design': design,
      'x-studio-person': `load-${agent}`,
      'x-studio-person-name': `Load agent ${agent}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'terminal', arguments: { command }, _meta: { 'endofszn/runId': runId } } }),
  });
  const json = await response.json().catch(() => ({}));
  return { status: response.status, error: json.error?.message ?? (json.result?.isError ? json.result.content?.[0]?.text?.split('\n')[0] : null) };
}

const kindOf = command => (command.startsWith('studio ') ? `studio ${command.split(/[\s;&|]+/)[1]}` : 'shell');
const samples = [];
const failures = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function simulate(agent) {
  const recording = sessions[agent % sessions.length];
  const store = options.store ?? recording.store;
  const started = performance.now();
  let design;
  try {
    design = (await graph('mutation($name: String!, $brand: StudioBrandInput) { createStudioDesign(name: $name, brand: $brand) { id } }', { name: `Load ${agent}`, brand: recording.brand ?? null }, { store, actor: platform })).createStudioDesign;
    for (const command of recording.setup ?? []) await graph('mutation($design: String!, $command: String!) { runStudioCommand(design: $design, command: $command) { exitCode } }', { design: design.id, command }, { store, actor: platform });
    const runId = randomUUID();
    let previous = 0;
    for (const { at, command } of recording.commands) {
      if (skipBrowser && BROWSER.test(command)) continue;
      await sleep(Math.min(maxGapMs, Math.max(0, at - previous)) / speed);
      previous = at;
      const sent = performance.now();
      const answer = await terminal(store, design.id, agent, runId, command);
      const ms = performance.now() - sent;
      samples.push({ kind: kindOf(command), ms, ok: answer.status === 200 && !answer.error, first: samples.every(sample => sample.agent !== agent), agent });
      if (answer.status !== 200 || (answer.error && /busy|unavailable|stopped unexpectedly|too many|throttl/i.test(answer.error))) failures.push({ agent, command: command.slice(0, 80), status: answer.status, error: answer.error });
    }
    await graph('mutation($design: String!) { endStudioRun(design: $design, summary: "Load test changes", outcome: "finished") { number } }', { design: design.id }, { store, actor: { kind: 'assistant', name: 'Builder', runId } });
  } catch (error) {
    failures.push({ agent, command: null, status: null, error: String(error.message ?? error) });
  } finally {
    if (design) {
      await graph('mutation($design: String!) { stopStudioSessions(design: $design) }', { design: design.id }, { store, actor: platform }).catch(() => undefined);
      await graph('mutation($id: String!) { archiveStudioDesign(id: $id) { status } }', { id: design.id }, { store, actor: platform }).catch(() => undefined);
    }
  }
  return performance.now() - started;
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]);
}

const startedAt = new Date();
const wall = performance.now();
console.log(`Replaying ${sessions.length} recorded session(s) with ${agents} agents over a ${rampSeconds} s ramp at ${speed}× speed${skipBrowser ? ', without browser commands' : ''}`);
const runs = await Promise.all(Array.from({ length: agents }, (_, agent) => sleep((agent * rampSeconds * 1000) / Math.max(1, agents)).then(() => simulate(agent))));
const kinds = [...new Set(samples.map(sample => sample.kind))].sort();
const report = {
  ranAt: startedAt.toISOString(),
  agents,
  sessions: sessions.map(session => session.task),
  wallSeconds: Math.round((performance.now() - wall) / 1000),
  commands: samples.length,
  errors: samples.filter(sample => !sample.ok).length,
  failures: failures.slice(0, 50),
  firstCommand: { p50: percentile(samples.filter(sample => sample.first).map(sample => sample.ms), 50), p95: percentile(samples.filter(sample => sample.first).map(sample => sample.ms), 95) },
  byKind: Object.fromEntries(
    kinds.map(kind => {
      const values = samples.filter(sample => sample.kind === kind && !sample.first).map(sample => sample.ms);
      return [kind, { count: values.length, p50: percentile(values, 50), p95: percentile(values, 95), max: percentile(values, 100) }];
    }),
  ),
  agentMinutes: { p50: percentile(runs, 50) / 60_000, max: percentile(runs, 100) / 60_000 },
};
await mkdir(path.join(here, '..', 'bench', 'results'), { recursive: true });
const out = path.join(here, '..', 'bench', 'results', `load-${startedAt.toISOString().replace(/[:.]/g, '-')}.json`);
await writeFile(out, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ ...report, failures: report.failures.length }, null, 2));
console.log(`Report: ${path.relative(process.cwd(), out)}`);
if (failures.length) process.exitCode = 1;
