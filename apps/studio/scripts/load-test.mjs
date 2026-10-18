import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

async function internal(method, route, store, body) {
  const response = await fetch(`${studio}/internal/studio${route}`, { method, headers: { 'content-type': 'application/json', 'x-internal-key': key, 'x-studio-store': store }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${method} ${route} → ${response.status} ${JSON.stringify(data).slice(0, 200)}`);
  return data;
}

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
    design = await internal('POST', '/designs', store, { store, name: `Load ${agent}`, actor: { kind: 'platform', name: 'Load test' }, from: { kind: 'template', brand: recording.brand ?? null } });
    for (const command of recording.setup ?? []) await internal('POST', `/designs/${design.id}/command`, store, { actor: { kind: 'platform', name: 'Load test' }, command });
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
    await internal('POST', `/designs/${design.id}/run-ended`, store, { actor: { kind: 'builder', name: 'Builder', runId }, summary: 'Load test changes', outcome: 'finished' });
  } catch (error) {
    failures.push({ agent, command: null, status: null, error: String(error.message ?? error) });
  } finally {
    if (design) {
      await internal('POST', `/designs/${design.id}/sessions/stop`, store).catch(() => undefined);
      await internal('PATCH', `/designs/${design.id}`, store, { status: 'archived' }).catch(() => undefined);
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
