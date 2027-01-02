#!/usr/bin/env node
// Compares ways of keeping the merchant assistant's memory in its window on the long chats (tasks/long-chat): each
// arm runs the assistant from merchant.yaml with only its `memory:` and model `context_window` changed, on a window
// scaled down so compaction happens within a chat of a few turns, and reports success, recall without looking things
// up again, cost, tokens and compactions. Needs the local stack; each arm starts its own agent on a spare port.
//   node apps/workspace/bench/memory-arms.mjs [--window=60000] [--repeat=1]
import { spawn } from 'node:child_process';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const agentDir = path.resolve(here, '../../agent');
const options = Object.fromEntries(process.argv.slice(2).map(arg => arg.replace(/^--/, '').split('=')));
const window = Number(options.window ?? 60000);
const repeat = Number(options.repeat ?? 1);

const ARMS = [
  { name: 'no compaction', window: 1000000, memory: {} },
  { name: 'summarise only', window, memory: { keep_recent_turns: 2, in_turn_clear_at: 1.0, min_chars: 100000000 } },
  { name: 'mask, then summarise', window, memory: { keep_recent_turns: 2, in_turn_clear_at: 1.0 } },
  { name: 'mask, summarise, clear within a turn', window, memory: { keep_recent_turns: 2 } },
];

/** merchant.yaml with the deep model's window and the assistant's memory settings replaced, nothing else. */
function variant(base, arm) {
  const memory = { compact_at: 0.7, compact_to: 0.5, keep_recent_turns: 8, in_turn_clear_at: 0.85, summarize_model: 'default', ...arm.memory };
  const block = ['    memory:', ...Object.entries(memory).map(([key, value]) => `      ${key}: ${value}`)].join('\n');
  const windowLine = /(\n  deep:\n(?:    .*\n)*?    context_window: )\d+/;
  const memoryBlock = /\n    memory:\n(?:      .*\n)+/;
  if (!windowLine.test(base) || !memoryBlock.test(base)) throw new Error('merchant.yaml no longer has the expected memory block or deep model window');
  return base.replace(windowLine, `$1${arm.window}`).replace(memoryBlock, `\n${block}\n`);
}

async function waitFor(url) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (await fetch(url).then(response => response.ok, () => false)) return;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  throw new Error(`${url} never answered`);
}

function run(command, args, env, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.on('data', chunk => (out += chunk));
    child.on('exit', code => (code === 0 || code === 1 ? resolve(out) : reject(new Error(`${command} exited ${code}`))));
  });
}

const base = await readFile(path.join(agentDir, 'merchant.yaml'), 'utf8');
const rows = [];
for (const [index, arm] of ARMS.entries()) {
  const file = path.join(agentDir, `.bench-merchant-${index}.yaml`);
  await writeFile(file, variant(base, arm));
  const port = 8120 + index;
  const agent = spawn('uv', ['run', 'python', 'serve.py', '--config', path.basename(file), '--port', String(port)], {
    cwd: agentDir,
    env: { ...process.env, SKILLS_CATALOG_URL: 'http://localhost:3103/api/agent/skills/catalog/merchant' },
    stdio: 'ignore',
  });
  try {
    await waitFor(`http://localhost:${port}/ping`);
    for (let round = 0; round < repeat; round++) {
      process.stderr.write(`\n== ${arm.name} (window ${arm.window}), round ${round + 1}\n`);
      const out = await run('node', [path.join(here, 'run.mjs'), '--long-chat'], { MERCHANT_URL: `http://localhost:${port}/invocations` }, path.resolve(here, '../../..'));
      const report = JSON.parse(out.slice(out.indexOf('{')));
      const results = JSON.parse(await readFile(path.resolve(here, '../../..', report.results, 'results.json'), 'utf8')).results;
      for (const result of results) {
        rows.push({
          arm: arm.name,
          task: result.id,
          success: result.success,
          recalled: result.assertions?.[0]?.ok ?? false,
          fromMemory: result.assertions?.find(item => item.kind === 'no-commands')?.ok ?? false,
          costUsd: result.costUsd,
          inputTokens: (result.usage?.inputTokens ?? 0) + (result.usage?.cacheReadInputTokens ?? 0) + (result.usage?.cacheWriteInputTokens ?? 0),
          cacheRead: result.usage?.cacheReadInputTokens ?? 0,
          memoryTokens: result.memory?.tokens,
          compactions: result.memory?.compactions,
          minutes: Math.round((result.timeMs ?? 0) / 6000) / 10,
        });
      }
    }
  } finally {
    agent.kill('SIGTERM');
    await rm(file, { force: true });
  }
}
console.table(rows);
process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
